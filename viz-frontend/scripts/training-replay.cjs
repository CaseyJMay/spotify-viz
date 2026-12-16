#!/usr/bin/env node
// Replay Fun Mode training exports through the current engine and director.
//
//   node scripts/training-replay.cjs ~/Downloads/"VizJam Training"/*.json
//
// Each song's saved clips are stitched back into one timeline (by when they
// were recorded), run through a fresh engine, and compared with the person's
// marks: where they wanted a GIF, and how they rated VizJam's own picks.
// Needs the compiled engine: run `npm run test:regressions` first.
const fs = require("fs");
const path = require("path");
const BUILD = process.env.VIZJAM_BUILD || "/tmp/vizjam-regression";
const { MusicEngine } = require(path.join(BUILD, "audio/engine.js"));
const { createFunDirectorState, updateFunDirector } = require(path.join(BUILD, "funMode/director.js"));

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: node scripts/training-replay.cjs <export.json> [...]");
  process.exit(1);
}

// Collect examples from every file, without duplicates (each export holds all).
const examples = new Map();
for (const file of files) {
  for (const example of JSON.parse(fs.readFileSync(file, "utf8")).examples) examples.set(example.id, example);
}

const bySong = new Map();
for (const e of examples.values()) {
  const title = e.song ? `${e.song.title} (${e.song.artists})` : "Unknown song";
  if (!bySong.has(title)) bySong.set(title, []);
  bySong.get(title).push(e);
}

const fmt = (ms) => (ms < 0 ? "-" : "") + `${Math.floor(Math.abs(ms) / 60000)}:${((Math.abs(ms) % 60000) / 1000).toFixed(1).padStart(4, "0")}`;
const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

for (const [title, list] of bySong) {
  // Wall-clock time of each mark; song time = wall - offset (from the marks
  // that recorded a song position, which were taken at the mark).
  const wallOf = (e) => Date.parse(e.createdAt);
  // (Before Dec 16, rated picks saved the position when rated, not when fired,
  // so prefer marks; use them only if there's nothing else.)
  const marked = list.filter((e) => e.source === "marked" && e.songPositionMs !== null);
  const offsets = (marked.length ? marked : list.filter((e) => e.songPositionMs !== null)).map((e) => wallOf(e) - e.songPositionMs);
  const offset = offsets.length ? median(offsets) : 0;
  const songTime = (wall) => wall - offset;

  // Stitch every clip's frames onto one timeline.
  const frames = [];
  for (const e of list) {
    const clipStart = wallOf(e) - e.markerOffsetMs;
    for (const f of e.frames) frames.push({ wall: clipStart + f.offsetMs, bands: f.bands });
  }
  frames.sort((a, b) => a.wall - b.wall);
  const timeline = [];
  for (const f of frames) if (!timeline.length || f.wall - timeline[timeline.length - 1].wall >= 8) timeline.push(f);

  // Run each stretch of continuous coverage through a fresh engine.
  const fired = [];
  let engine = null;
  let director = null;
  let segmentStart = 0;
  let last = -Infinity;
  const segments = [];
  for (const f of timeline) {
    if (f.wall - last > 1000) {
      engine = new MusicEngine();
      director = createFunDirectorState(-60000);
      segmentStart = f.wall;
      segments.push([songTime(f.wall), songTime(f.wall)]);
    }
    // The app tells the engine when the track changes; do the same at 0:00.
    if (songTime(last) < 0 && songTime(f.wall) >= 0 && last > -Infinity) engine.newSong();
    last = f.wall;
    segments[segments.length - 1][1] = songTime(f.wall);
    const music = engine.update(f.bands, f.wall - segmentStart + 1);
    const moment = updateFunDirector(director, music, f.wall - segmentStart + 1);
    if (moment) fired.push({ at: songTime(f.wall + (moment.at - (f.wall - segmentStart + 1))), reason: moment.reason, kind: music.section.climaxKind });
  }

  const marks = list.filter((e) => e.source === "marked").map((e) => songTime(wallOf(e))).sort((a, b) => a - b);
  const ratings = list.filter((e) => e.source === "rated").map((e) => ({ at: songTime(wallOf(e)), rating: e.rating })).sort((a, b) => a.at - b.at);

  console.log(`\n== ${title}`);
  console.log(`   covered: ${segments.map(([a, b]) => `${fmt(a)}–${fmt(b)}`).join(", ")}`);
  // Runs of marks (gaps under 9 s) read better than every mark.
  const runs = [];
  for (const t of marks) {
    const run = runs[runs.length - 1];
    if (run && t - run.end < 9000) { run.end = t; run.count++; } else runs.push({ start: t, end: t, count: 1 });
  }
  console.log(`   you marked: ${runs.map((r) => r.count > 1 ? `${fmt(r.start)}–${fmt(r.end)} (${r.count}, every ${((r.end - r.start) / (r.count - 1) / 1000).toFixed(1)} s)` : fmt(r.start)).join(", ") || "nothing"}`);
  console.log(`   you rated VizJam's picks: ${ratings.map((r) => `${fmt(r.at)} ${r.rating}`).join(", ") || "none"}`);
  console.log(`   VizJam now fires: ${fired.map((m) => `${fmt(m.at)} ${m.reason}${m.reason !== "sustain" ? `(${m.kind})` : ""}`).join(", ") || "nothing"}`);
}
