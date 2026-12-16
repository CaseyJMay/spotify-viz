#!/usr/bin/env node
// Score the Fun Mode detector against training exports, and try alternative
// settings. Every song's clips are stitched into one timeline, replayed
// through the engine and director, and compared with your marks and ratings.
//
//   npm run test:regressions          # compiles the engine to /tmp/vizjam-regression
//   node scripts/training-tune.cjs ~/Downloads/"VizJam Training"/*.json
//   node scripts/training-tune.cjs <exports...> settleMs=16000 releaseJump=3
//   DETAILS=1 node scripts/training-tune.cjs <exports...>     # per song
//
// Settings are the keys of ENGINE_TUNING (audio/engine.ts) and
// DIRECTOR_TUNING (funMode/director.ts). Score = drops caught at the start
// of a marked run, minus false starts, minus 0.3 per mid-run start, plus
// 0.1 x (follow-ups inside runs - 2 x follow-ups outside).

const fs = require("fs");
const fmt = (ms) => (ms < 0 ? "-" : "") + `${Math.floor(Math.abs(ms) / 60000)}:${((Math.abs(ms) % 60000) / 1000).toFixed(1).padStart(4, "0")}`;

function loadTraining(files) {
  const examples = new Map();
  for (const file of files) for (const e of JSON.parse(fs.readFileSync(file, "utf8")).examples) examples.set(e.id, e);
  const bySong = new Map();
  for (const e of examples.values()) { const t = e.song ? `${e.song.title} (${e.song.artists})` : "Unknown"; if (!bySong.has(t)) bySong.set(t, []); bySong.get(t).push(e); }
  const median = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const songs = []; const chunks = []; let offsetFrames = 0;
  for (const [title, list] of bySong) {
    const wallOf = (e) => Date.parse(e.createdAt);
    const marked = list.filter((e) => e.source === "marked" && e.songPositionMs !== null);
    const offs = (marked.length ? marked : list.filter((e) => e.songPositionMs !== null)).map((e) => wallOf(e) - e.songPositionMs);
    const off = offs.length ? median(offs) : 0;
    const frames = [];
    for (const e of list) { const c = wallOf(e) - e.markerOffsetMs; for (const f of e.frames) frames.push({ t: c + f.offsetMs - off, b: f.bands }); }
    frames.sort((a, b) => a.t - b.t);
    const tl = []; for (const f of frames) if (!tl.length || f.t - tl[tl.length - 1].t >= 8) tl.push(f);
    const times = new Float64Array(tl.length); const bands = new Float32Array(tl.length * 25);
    tl.forEach((f, i) => { times[i] = f.t; for (let k = 0; k < 25; k++) bands[i * 25 + k] = f.b[k] || 0; });
    chunks.push({ times, bands });
    songs.push({ title, frames: tl.length, start: offsetFrames,
      marks: marked.map((e) => wallOf(e) - off).sort((a, b) => a - b),
      ratings: list.filter((e) => e.source === "rated").map((e) => ({ at: wallOf(e) - off, rating: e.rating, detected: e.detected ?? null })).sort((a, b) => a.at - b.at),
      exportDate: list.map((e) => e.createdAt).sort()[0] });
    offsetFrames += tl.length;
  }
  const T = new Float64Array(offsetFrames), B = new Float32Array(offsetFrames * 25); let o = 0;
  for (const c of chunks) { T.set(c.times, o); B.set(c.bands, o * 25); o += c.times.length; }
  return { T, B, SONGS: songs };
}

const BUILD = process.env.BUILD || "/tmp/vizjam-regression";
const MODS = { eng: require(BUILD + "/audio/engine.js"), dir: require(BUILD + "/funMode/director.js") };
const DEFAULTS = { eng: { ...MODS.eng.ENGINE_TUNING }, dir: { ...MODS.dir.DIRECTOR_TUNING } };
function freshModules() {
  // Reset every setting to its default, so tests never leak into each other.
  Object.assign(MODS.eng.ENGINE_TUNING, DEFAULTS.eng);
  Object.assign(MODS.dir.DIRECTOR_TUNING, DEFAULTS.dir);
  return MODS;
}
function evaluate(engineTune = {}, directorTune = {}, opts = {}) {
  const { eng, dir: d } = freshModules();
  Object.assign(eng.ENGINE_TUNING, engineTune);
  Object.assign(d.DIRECTOR_TUNING, directorTune);
  const tot = { runs: 0, caught: 0, falseStarts: 0, mid: 0, susIn: 0, susOut: 0, details: [] };
  const songs = opts.songs ? SONGS.filter(opts.songs) : SONGS;
  const band = new Array(25);
  for (const s of songs) {
    const fired = []; const segs = [];
    let engine = null, director = null, segStart = 0, last = -Infinity;
    for (let i = s.start; i < s.start + s.frames; i++) {
      const t = T[i];
      if (t - last > 1000) { engine = new eng.MusicEngine(); director = d.createFunDirectorState(-60000); segStart = t; segs.push([t, t]); }
      if (last < 0 && t >= 0 && last > -Infinity) engine.newSong();
      last = t; segs[segs.length - 1][1] = t;
      for (let k = 0; k < 25; k++) band[k] = B[i * 25 + k];
      const now = t - segStart + 1;
      const music = engine.update(band, now);
      const m = d.updateFunDirector(director, music, now);
      if (m) fired.push({ at: t + (m.at - now), reason: m.reason, kind: music.section.climaxKind });
    }
    const runs = [];
    for (const t of s.marks) { const r = runs[runs.length - 1]; if (r && t - r.end < 9000) r.end = t; else runs.push({ start: t, end: t }); }
    const covered = (t) => segs.some(([a, b]) => t >= a && t <= b);
    const near = (t, kinds, w = 1500) => s.ratings.some((r) => Math.abs(r.at - t) < w && kinds.includes(r.rating));
    let caught = 0, nruns = 0, fs_ = 0, mid = 0, sin = 0, sout = 0;
    for (const r of runs) {
      if (!covered(r.start - 3000) && !covered(r.start - 500)) continue;
      nruns++;
      if (fired.some((m) => m.reason !== "sustain" && m.at >= r.start - 1500 && m.at <= r.start + 2500)) caught++;
    }
    const inRun = (t) => runs.some((r) => t >= r.start - 1500 && t <= r.end + 2000);
    const atStart = (t) => runs.some((r) => t >= r.start - 1500 && t <= r.start + 2500);
    for (const m of fired) {
      if (m.at < 0) continue;
      if (m.reason === "sustain") {
        if (near(m.at, ["false", "early", "late"])) sout++;
        else if (inRun(m.at) || near(m.at, ["good"])) sin++;
        else sout++;
      } else {
        if (near(m.at, ["good"]) && !near(m.at, ["false"])) { /* rated good: counts as a good start */ if (!atStart(m.at)) caught++, nruns++; }
        else if (near(m.at, ["false"]) || !inRun(m.at)) fs_++;
        else if (!atStart(m.at)) mid++;
      }
    }
    tot.runs += nruns; tot.caught += caught; tot.falseStarts += fs_; tot.mid += mid; tot.susIn += sin; tot.susOut += sout;
    if (opts.details) tot.details.push({ title: s.title, runs: runs.map((r) => fmt(r.start) + "–" + fmt(r.end)).join(" "), fired: fired.filter((m) => m.at >= 0).map((m) => fmt(m.at) + (m.reason === "sustain" ? "s" : m.reason[0].toUpperCase())).join(" "), caught, nruns, fs: fs_ });
  }
  tot.score = tot.caught - tot.falseStarts - 0.3 * tot.mid + 0.1 * (tot.susIn - 2 * tot.susOut);
  tot.recall = tot.caught / Math.max(1, tot.runs);
  tot.precision = tot.caught / Math.max(1, tot.caught + tot.falseStarts + 0.3 * tot.mid);
  tot.susPrecision = tot.susIn / Math.max(1, tot.susIn + tot.susOut);
  return tot;
}

const args = process.argv.slice(2);
const files = args.filter((a) => !a.includes("="));
if (!files.length) { console.error("usage: training-tune.cjs <exports...> [setting=value ...]"); process.exit(1); }
const { T, B, SONGS } = loadTraining(files);
const settings = Object.fromEntries(args.filter((a) => a.includes("=")).map((a) => { const [k, v] = a.split("="); return [k, v === "true" ? true : v === "false" ? false : Number(v)]; }));
const engineTune = {}, directorTune = {};
for (const [k, v] of Object.entries(settings)) {
  if (k in DEFAULTS.eng) engineTune[k] = v; else if (k in DEFAULTS.dir) directorTune[k] = v;
  else { console.error(`unknown setting ${k}; try: ${[...Object.keys(DEFAULTS.eng), ...Object.keys(DEFAULTS.dir)].join(", ")}`); process.exit(1); }
}
const r = evaluate(engineTune, directorTune, { details: !!process.env.DETAILS });
if (process.env.DETAILS) for (const d of r.details) console.log(d.title.slice(0, 30).padEnd(30), `${d.caught}/${d.nruns} false ${d.fs} | runs ${d.runs} | fired ${d.fired}`);
console.log(`${SONGS.length} songs | score ${r.score.toFixed(1)} | drops caught ${r.caught}/${r.runs}, false starts ${r.falseStarts}, mid-run ${r.mid} | follow-ups ${r.susIn} in / ${r.susOut} out (${(r.susPrecision * 100).toFixed(0)}%)`);
