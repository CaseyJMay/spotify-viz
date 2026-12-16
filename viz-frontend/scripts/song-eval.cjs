#!/usr/bin/env node
// Score Fun Mode against whole-song training takes (vizjam-song-*.json, from
// the training dock's "Export songs for Claude"). Each song was heard start to
// finish and every moment that deserved a GIF was marked, so a fire anywhere
// else is a misfire. That makes this the honest measure of random firing.
//
//   npm run test:regressions        # compiles the engine to /tmp/vizjam-regression
//   node scripts/song-eval.cjs ~/Downloads/"VizJam Training"/vizjam-song-*.json
//   DETAILS=1 node scripts/song-eval.cjs <files...>     # per song
//   node scripts/song-eval.cjs <files...> bassDropDb=52 sustainBars=2
//                                     # try settings (ENGINE_TUNING / DIRECTOR_TUNING keys)
//
// Marks within 8 s of each other are one run; a run's first mark is when it
// should start. A fire (drop or release, not a follow-up) counts as a hit from
// 2 s before to 1.5 s after a run's start, "mid-run" inside a run, and a
// misfire anywhere else. Timing is reported separately: how many runs had a
// start fire within 0.3 s and within 1 s of their first mark.
//
// The headline numbers:
//   precision       share of start fires that began a marked run
//   misfires/hour   fires outside any run, per hour of listening
//   F0.5            precision-weighted score (precision counts double)

const fs = require("fs");

const BUILD = process.env.BUILD || "/tmp/vizjam-regression";
const RUN_GAP_MS = 8000;
const HIT_BEFORE_MS = 2000;
const HIT_AFTER_MS = 1500;

/** Load one exported take: frames back to times and 0..1 bands. */
function loadTake(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (data.schema !== "vizjam-song-take/v1") throw new Error(`${file}: not a VizJam song take`);
  const timesBytes = Buffer.from(data.frames.timesFloat32, "base64");
  const bandBytes = Buffer.from(data.frames.bandsUint16, "base64");
  const times = new Float32Array(timesBytes.buffer.slice(timesBytes.byteOffset, timesBytes.byteOffset + timesBytes.byteLength));
  const raw = new Uint16Array(bandBytes.buffer.slice(bandBytes.byteOffset, bandBytes.byteOffset + bandBytes.byteLength));
  const bands = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bands[i] = raw[i] / data.frames.bandScale;
  return { file, ...data, times, bandsFlat: bands, bandCount: data.frames.bandCount };
}

function runsOf(marks) {
  const runs = [];
  for (const { atMs } of [...marks].sort((a, b) => a.atMs - b.atMs)) {
    const last = runs[runs.length - 1];
    if (last && atMs - last.end <= RUN_GAP_MS) last.end = atMs;
    else runs.push({ start: atMs, end: atMs });
  }
  return runs;
}

/** Replay one take through a fresh engine and director; return its fires. */
function replay(take, mods) {
  const engine = new mods.eng.MusicEngine();
  const director = mods.dir.createFunDirectorState(-60000);
  const fires = [];
  const n = take.bandCount;
  for (let i = 0; i < take.times.length; i += 1) {
    const t = take.times[i];
    const music = engine.update(take.bandsFlat.subarray(i * n, i * n + n), t);
    const moment = mods.dir.updateFunDirector(director, music, t);
    if (moment) fires.push({ atMs: t, reason: moment.reason });
  }
  return fires;
}

function score(take, fires) {
  const runs = runsOf(take.marks);
  const starts = fires.filter((f) => f.reason !== "sustain");
  const result = { hits: 0, misfires: 0, midRun: 0, missed: 0, runs: runs.length, lagMs: [], misfireTimes: [], within300: 0, within1000: 0 };
  const hitRuns = new Set();
  for (const fire of starts) {
    const run = runs.find((r) => fire.atMs >= r.start - HIT_BEFORE_MS && fire.atMs <= r.start + HIT_AFTER_MS);
    if (run && !hitRuns.has(run)) {
      hitRuns.add(run);
      result.hits += 1;
      result.lagMs.push(fire.atMs - run.start);
    } else if (runs.some((r) => fire.atMs > r.start && fire.atMs <= r.end + 4000)) {
      result.midRun += 1;
    } else {
      result.misfires += 1;
      result.misfireTimes.push(fire.atMs);
    }
  }
  result.missed = runs.length - hitRuns.size;
  for (const lag of result.lagMs) {
    if (Math.abs(lag) <= 300) result.within300 += 1;
    if (Math.abs(lag) <= 1000) result.within1000 += 1;
  }
  return result;
}

const fmt = (ms) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, "0")}`;

function main() {
  const files = process.argv.slice(2).filter((f) => f.endsWith(".json"));
  if (!files.length) {
    console.error("usage: node scripts/song-eval.cjs <vizjam-song-*.json...>");
    process.exit(1);
  }
  const mods = { eng: require(BUILD + "/audio/engine.js"), dir: require(BUILD + "/funMode/director.js") };
  // Settings to try, as key=value: ENGINE_TUNING or DIRECTOR_TUNING keys.
  for (const arg of process.argv.slice(2).filter((a) => a.includes("=") && !a.endsWith(".json"))) {
    const [key, raw] = arg.split("=");
    const value = raw === "true" ? true : raw === "false" ? false : Number(raw);
    const table = key in mods.eng.ENGINE_TUNING ? mods.eng.ENGINE_TUNING : key in mods.dir.DIRECTOR_TUNING ? mods.dir.DIRECTOR_TUNING : null;
    if (!table) throw new Error(`unknown setting ${key}`);
    table[key] = value;
  }
  const total = { hits: 0, misfires: 0, midRun: 0, missed: 0, runs: 0, minutes: 0, lagMs: [], songs: 0, quietSongs: 0, quietClean: 0, within300: 0, within1000: 0 };
  for (const file of files) {
    const take = loadTake(file);
    const fires = replay(take, mods);
    const r = score(take, fires);
    total.songs += 1;
    total.minutes += take.durationMs / 60000;
    if (r.runs === 0) {
      total.quietSongs += 1;
      if (r.misfires === 0) total.quietClean += 1;
    }
    for (const k of ["hits", "misfires", "midRun", "missed", "runs", "within300", "within1000"]) total[k] += r[k];
    total.lagMs.push(...r.lagMs);
    if (process.env.DETAILS) {
      console.log(
        `${take.song.title} (${take.song.artists}) ${fmt(take.durationMs)}: runs ${r.runs}, hit ${r.hits}, missed ${r.missed}, ` +
          `misfires ${r.misfires}${r.misfireTimes.length ? " at " + r.misfireTimes.map(fmt).join(" ") : ""}, mid-run ${r.midRun}` +
          (take.marks.length ? ` | marks ${runsOf(take.marks).map((x) => fmt(x.start)).join(" ")}` : "")
      );
    }
  }
  const fired = total.hits + total.misfires + total.midRun;
  const lag = total.lagMs.sort((a, b) => a - b)[Math.floor(total.lagMs.length / 2)];
  const precision = fired ? total.hits / fired : 0;
  const recall = total.runs ? total.hits / total.runs : 0;
  const f05 = precision + recall > 0 ? (1.25 * precision * recall) / (0.25 * precision + recall) : 0;
  const summary = {
    songs: total.songs,
    minutes: +total.minutes.toFixed(1),
    runs: total.runs,
    caught: total.hits,
    within300: total.within300,
    within1000: total.within1000,
    misfires: total.misfires,
    misfiresPerHour: +((total.misfires / Math.max(1, total.minutes)) * 60).toFixed(1),
    midRun: total.midRun,
    precision: +precision.toFixed(3),
    recall: +recall.toFixed(3),
    f05: +f05.toFixed(3),
    quietSongsLeftAlone: `${total.quietClean}/${total.quietSongs}`,
    medianLagMs: lag === undefined ? null : Math.round(lag),
  };
  if (process.env.JSON) {
    console.log(JSON.stringify(summary));
    return;
  }
  console.log(
    `${total.songs} songs (${total.minutes.toFixed(0)} min) | runs caught ${total.hits}/${total.runs} ` +
      `(${total.within300} within 0.3 s, ${total.within1000} within 1 s) | ` +
      `misfires ${total.misfires} (${summary.misfiresPerHour}/hour), mid-run ${total.midRun} | ` +
      `precision ${Math.round(100 * precision)}% | recall ${Math.round(100 * recall)}% | F0.5 ${f05.toFixed(2)} | ` +
      `quiet songs left alone ${summary.quietSongsLeftAlone}` +
      (lag !== undefined ? ` | median lag ${Math.round(lag)} ms` : "")
  );
}

if (require.main === module) main();
module.exports = { loadTake, runsOf, replay, score };
