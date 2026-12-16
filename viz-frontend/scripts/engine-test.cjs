// Music engine tests: synthesize tracks with known tempo and drum hits, run
// them through the same band analysis the browser uses, and check what the
// engine hears. Run via `npm run test:regressions`.
const assert = require("node:assert/strict");
const { MusicEngine } = require("/tmp/vizjam-regression/audio/engine.js");
const { analyzePcm } = require("/tmp/vizjam-regression/audio/offline.js");
const { createFunDirectorState, updateFunDirector, SUSTAIN_BARS, SUSTAIN_MAX } = require("/tmp/vizjam-regression/funMode/director.js");

const RATE = 44100;

function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
}

/**
 * A simple four-on-the-floor arrangement: kick on every beat, snare on 2 and
 * 4, offbeat hats, a sustained bass note per bar and a soft chord pad.
 * `drumsOff` mutes the drums between two times (seconds) for a breakdown.
 */
// bassOff: [from, to] s with no bass line (an EDM-style build); riser: [from, to] s
// of rising high noise (the build's riser).
function makeTrack({ bpm, seconds, gain = 1, drums = true, drumsOff = null, seed = 7, groove = "four", bassOff = null, riser = null }) {
  const out = new Float32Array(Math.floor(seconds * RATE));
  const noise = rng(seed);
  const beat = 60 / bpm;
  const kicks = [];
  const drumsAt = (t) => drums && !(drumsOff && t >= drumsOff[0] && t < drumsOff[1]);
  const add = (start, length, fn) => {
    const s0 = Math.floor(start * RATE);
    const n = Math.floor(length * RATE);
    for (let i = 0; i < n && s0 + i < out.length; i++) out[s0 + i] += fn(i / RATE);
  };
  for (let n = 0, t = 0.25; t < seconds; n++, t = 0.25 + n * beat) {
    if (drumsAt(t)) {
      // "four"/"triplet": a kick on every beat. "hiphop": kicks on 1, the "and" of 2 and on 3.
      const kickTimes = groove !== "hiphop" ? [t] : n % 2 === 0 ? [t] : [t + beat / 2];
      for (const kt of kickTimes) {
        kicks.push(kt * 1000);
        let phase = 0;
        add(kt, 0.4, (x) => {
          phase += (2 * Math.PI * (45 + 85 * Math.exp(-x / 0.03))) / RATE;
          return Math.sin(phase) * Math.exp(-x / 0.12) * 0.9;
        });
      }
      if (n % 4 === 1 || n % 4 === 3) {
        add(t, 0.25, (x) => (noise() * 0.6 * Math.exp(-x / 0.06) + Math.sin(2 * Math.PI * 190 * x) * 0.3 * Math.exp(-x / 0.05)));
      }
      // Hats: offbeat eighths, or (groove "triplet") three per beat, accented
      // like a shuffle, so the rhythm also suggests 1.5x the tempo.
      const hats = groove === "triplet" ? [1 / 3, 2 / 3] : [1 / 2];
      for (const at of hats) {
        let last = 0;
        add(t + beat * at, 0.06, (x) => {
          const v = noise();
          const high = v - last;
          last = v;
          return high * (groove === "triplet" ? 0.3 : 0.22) * Math.exp(-x / 0.015);
        });
      }
    }
    if (n % 4 === 0) {
      const root = [55, 43.65, 49, 41.2][(n / 4) % 4];
      add(t, beat * 4, (x) => {
        const env = Math.min(1, x / 0.02) * Math.min(1, (beat * 4 - x) / 0.05);
        const pad = [root * 4, root * 5, root * 6].reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * x), 0) * 0.03;
        const bassLine = bassOff && t >= bassOff[0] && t < bassOff[1] ? 0 : Math.sin(2 * Math.PI * root * x) * 0.22;
        return (bassLine + pad) * env;
      });
    }
  }
  if (riser) {
    // Noise that rises in pitch and level across the build.
    let last = 0;
    const [from, to] = riser;
    add(from, to - from, (x) => {
      const v = noise();
      const high = v - last;
      last = v;
      return high * 0.25 * Math.pow(x / (to - from), 2);
    });
  }
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return { samples: out, kicks };
}

function run(track, options = {}) {
  const engine = new MusicEngine();
  const frames = analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 3, ...options });
  const log = [];
  for (const frame of frames) {
    const s = engine.update(frame.bands, frame.time);
    log.push({
      t: frame.time,
      bpm: s.beat.bpm,
      locked: s.beat.locked,
      isBeat: s.beat.isBeat,
      kick: s.kick.active,
      silent: s.silent,
      section: s.section.kind,
      energy: s.energy,
    });
  }
  return log;
}

const within = (value, target, tolerance) => Math.abs(value - target) <= tolerance;
const nearestDistance = (t, list) => list.reduce((best, x) => Math.min(best, Math.abs(x - t)), Infinity);
const report = [];

// 1-3. Tempo, beat alignment and kick detection across tempos.
for (const bpm of [90, 105, 120, 128, 140]) {
  const track = makeTrack({ bpm, seconds: 24 });
  const log = run(track);
  const late = log.filter((f) => f.t > 10000);
  const finalBpm = late[late.length - 1].bpm;
  assert.ok(within(finalBpm, bpm, bpm * 0.03), `${bpm} BPM track read as ${finalBpm.toFixed(1)} BPM`);
  assert.ok(late.every((f) => f.locked), `${bpm} BPM: beat clock should stay locked after 10 s`);

  const beats = late.filter((f) => f.isBeat).map((f) => f.t);
  const lateKicks = track.kicks.filter((k) => k > 10000 && k < 24000 - 100);
  const onTime = beats.filter((b) => nearestDistance(b, track.kicks) <= 50).length / beats.length;
  assert.ok(onTime >= 0.85, `${bpm} BPM: only ${(onTime * 100).toFixed(0)}% of beats land within 50 ms of a kick`);
  assert.ok(within(beats.length, lateKicks.length, Math.max(2, lateKicks.length * 0.08)), `${bpm} BPM: ${beats.length} beats for ${lateKicks.length} kicks`);

  const detections = log.filter((f) => f.kick && f.t > 2000).map((f) => f.t);
  const truth = track.kicks.filter((k) => k > 2000 && k < 24000 - 100);
  const matched = truth.filter((k) => detections.some((d) => d - k >= -20 && d - k <= 80)).length;
  const precise = detections.filter((d) => truth.some((k) => d - k >= -20 && d - k <= 80)).length;
  const recall = matched / truth.length;
  const precision = precise / Math.max(1, detections.length);
  assert.ok(recall >= 0.9, `${bpm} BPM: kick recall ${(recall * 100).toFixed(0)}%`);
  assert.ok(precision >= 0.85, `${bpm} BPM: kick precision ${(precision * 100).toFixed(0)}%`);

  const firstLock = log.find((f) => f.locked);
  report.push(`${bpm} BPM → ${finalBpm.toFixed(1)}, locked at ${(firstLock.t / 1000).toFixed(1)} s, beats on time ${(onTime * 100).toFixed(0)}%, kicks ${(recall * 100).toFixed(0)}% / ${(precision * 100).toFixed(0)}%`);
}

// 3b. A syncopated groove: the tempo comes from the whole kit, not a steady kick.
{
  const track = makeTrack({ bpm: 92, seconds: 24, groove: "hiphop" });
  const log = run(track);
  const finalBpm = log[log.length - 1].bpm;
  assert.ok(within(finalBpm, 92, 3) || within(finalBpm, 184, 5), `syncopated 92 BPM read as ${finalBpm.toFixed(1)}`);
  assert.ok(log.filter((f) => f.t > 12000).every((f) => f.locked), "syncopated groove should stay locked");
  report.push(`syncopated 92 BPM → ${finalBpm.toFixed(1)}`);
}

// 3b'. A shuffle (triplet hats) implies other tempos; the reading must not flip.
{
  const log = run(makeTrack({ bpm: 96, seconds: 30, groove: "triplet" }));
  const late = log.filter((f) => f.t > 10000);
  const readings = late.map((f) => f.bpm);
  const spread = Math.max(...readings) / Math.min(...readings);
  assert.ok(within(readings[readings.length - 1], 96, 3), `shuffle at 96 BPM read as ${readings[readings.length - 1].toFixed(1)}`);
  assert.ok(spread < 1.04, `shuffle tempo wandered ${Math.min(...readings).toFixed(0)}-${Math.max(...readings).toFixed(0)} BPM`);
  report.push(`shuffle 96 BPM → ${readings[readings.length - 1].toFixed(1)}, steady from 10 s`);
}

// 3c. The next song: the app announces track changes (engine.newSong), and the
// new tempo locks within a few seconds; unannounced (a DJ mix), it follows slower.
{
  const a = makeTrack({ bpm: 100, seconds: 16 });
  const b = makeTrack({ bpm: 128, seconds: 20, seed: 11 });
  const samples = new Float32Array(a.samples.length + b.samples.length);
  samples.set(a.samples);
  samples.set(b.samples, a.samples.length);
  const settle = (announce) => {
    const engine = new MusicEngine();
    const log = [];
    let announced = false;
    for (const frame of analyzePcm(samples, RATE, { jitterMs: 2, seed: 3 })) {
      if (announce && !announced && frame.time >= 16000) {
        engine.newSong();
        announced = true;
      }
      const m = engine.update(frame.bands, frame.time);
      log.push({ t: frame.time, bpm: m.beat.bpm, locked: m.beat.locked });
    }
    const at = log.find((f) => f.t > 16000 && f.locked && log.filter((g) => g.t >= f.t).every((g) => within(g.bpm, 128, 3)));
    return at ? (at.t - 16000) / 1000 : Infinity;
  };
  const announced = settle(true);
  const unannounced = settle(false);
  assert.ok(announced < 5, `announced song change took ${announced} s`);
  assert.ok(unannounced < 14, `unannounced tempo change took ${unannounced} s`);
  report.push(`next song 100 → 128 BPM: locked after ${announced.toFixed(1)} s (${unannounced.toFixed(1)} s unannounced)`);
}

// 3d. Downbeats: the bar's first beat (kick, no snare, a chord change).
for (const bpm of [100, 124]) {
  const track = makeTrack({ bpm, seconds: 30 });
  const engine = new MusicEngine();
  const barStarts = track.kicks.filter((_, n) => n % 4 === 0);
  const downbeats = [];
  for (const frame of analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 3 })) {
    if (engine.update(frame.bands, frame.time).beat.isDownbeat && frame.time > 15000) downbeats.push(frame.time);
  }
  const onBar = downbeats.filter((d) => nearestDistance(d, barStarts) <= 60).length;
  assert.ok(downbeats.length >= 6 && onBar / downbeats.length >= 0.9, `${bpm} BPM: ${onBar}/${downbeats.length} downbeats on the bar line`);
  report.push(`${bpm} BPM downbeats: ${onBar}/${downbeats.length} on the bar line`);
}

// 3e. The bass pulse: one even swell per kick, on time, no stray hills.
{
  const track = makeTrack({ bpm: 124, seconds: 20 });
  const engine = new MusicEngine();
  const pulses = [];
  for (const frame of analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 4 })) {
    const m = engine.update(frame.bands, frame.time);
    if (m.pulse.fired && frame.time > 6000) pulses.push({ t: frame.time, level: m.pulse.level });
  }
  const kicks = track.kicks.filter((k) => k > 6000 && k < 19900);
  const late = pulses.map((p) => p.t - kicks.reduce((best, k) => (Math.abs(k - p.t) < Math.abs(best - p.t) ? k : best), Infinity));
  const levels = pulses.map((p) => p.level);
  const mean = levels.reduce((a, b) => a + b, 0) / levels.length;
  const spread = Math.sqrt(levels.reduce((a, b) => a + (b - mean) ** 2, 0) / levels.length);
  assert.ok(within(pulses.length, kicks.length, 1), `${pulses.length} pulses for ${kicks.length} kicks`);
  assert.ok(late.every((d) => d >= -10 && d <= 90), `pulse timing vs kick: ${late.map(Math.round)}`);
  assert.ok(spread < 0.1, `pulse heights vary too much (sd ${spread.toFixed(2)})`);
  report.push(`bass pulse: ${pulses.length}/${kicks.length} kicks, ${Math.round(late.reduce((a, b) => a + b, 0) / late.length)} ms after the kick, height ${mean.toFixed(2)} ± ${spread.toFixed(2)}`);
}

// 4. Volume doesn't matter: the same song 24 dB quieter reads the same.
{
  const loud = run(makeTrack({ bpm: 120, seconds: 20 }));
  const quiet = run(makeTrack({ bpm: 120, seconds: 20, gain: 0.063 }));
  const kicks = (log) => log.filter((f) => f.kick).length;
  const bpmAt = (log) => log[log.length - 1].bpm;
  assert.ok(within(bpmAt(quiet), bpmAt(loud), 1), `quiet track tempo ${bpmAt(quiet)} vs ${bpmAt(loud)}`);
  assert.ok(within(kicks(quiet), kicks(loud), Math.max(2, kicks(loud) * 0.05)), `quiet ${kicks(quiet)} kicks vs loud ${kicks(loud)}`);
  const energy = (log) => log.slice(-300).reduce((sum, f) => sum + f.energy, 0) / 300;
  assert.ok(within(energy(quiet), energy(loud), 0.08), `quiet energy ${energy(quiet).toFixed(2)} vs ${energy(loud).toFixed(2)}`);
  report.push(`-24 dB: ${bpmAt(quiet).toFixed(1)} BPM, ${kicks(quiet)} kicks (full volume: ${kicks(loud)})`);
}

// 5. Silence: nothing fires.
{
  const log = run({ samples: new Float32Array(RATE * 6), kicks: [] });
  const late = log.filter((f) => f.t > 1000);
  assert.ok(late.every((f) => f.silent && !f.kick && !f.locked && !f.isBeat), "silence should be silent");
  assert.ok(late.every((f) => f.section === "silent"), "silence section");
}

// 5b. A pause: the tempo is forgotten, and the next song locks afresh.
{
  const a = makeTrack({ bpm: 128, seconds: 12 });
  const b = makeTrack({ bpm: 96, seconds: 14, seed: 13 });
  const gap = RATE * 5;
  const samples = new Float32Array(a.samples.length + gap + b.samples.length);
  samples.set(a.samples);
  samples.set(b.samples, a.samples.length + gap);
  const log = run({ samples, kicks: [] });
  const inGap = log.find((f) => f.t > 12000 + 4000);
  assert.equal(inGap.bpm, 0, `tempo still ${inGap.bpm} during a pause`);
  const end = log[log.length - 1];
  assert.ok(within(end.bpm, 96, 2) && end.locked, `after the pause: ${end.bpm} BPM`);
  report.push(`pause: tempo cleared, next song locked at ${end.bpm.toFixed(1)} BPM`);
}

// 6. Sustained notes without drums: no false kicks, no invented beat.
{
  const log = run(makeTrack({ bpm: 120, seconds: 14, drums: false }));
  const late = log.filter((f) => f.t > 3000);
  const falseKicks = late.filter((f) => f.kick).length;
  // The bass changes note once a bar; at most a few of those may read as a hit.
  assert.ok(falseKicks <= 8, `${falseKicks} false kicks on a drumless track`);
  assert.ok(!late[late.length - 1].locked || late.filter((f) => f.isBeat).length < 8, "no steady beat without drums");
  report.push(`drumless: ${falseKicks} kick detections in 11 s`);
}

// 7. Sections: a breakdown when the drums stop, a drop when they return.
{
  const log = run(makeTrack({ bpm: 124, seconds: 40, drumsOff: [16, 28] }));
  const at = (sec) => log.find((f) => f.t >= sec * 1000).section;
  assert.equal(at(12), "steady", `before the breakdown: ${at(12)}`);
  assert.equal(at(24), "breakdown", `during the breakdown: ${at(24)}`);
  const dropFrame = log.find((f) => f.t >= 28000 && f.section === "drop");
  assert.ok(dropFrame && dropFrame.t < 31000, "the drums' return should read as a drop");
  const keptTime = log.filter((f) => f.t > 16000 && f.t < 19000 && f.isBeat).length;
  report.push(`sections: steady → breakdown → drop at ${(dropFrame.t / 1000).toFixed(1)} s; ${keptTime} beats carried into the breakdown`);
}

// 8. Climaxes and Fun Mode's director: rare, and only when the music breaks open.
function direct(track) {
  const engine = new MusicEngine();
  const director = createFunDirectorState(0);
  const moments = [];
  const climaxes = [];
  for (const frame of analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 5 })) {
    const music = engine.update(frame.bands, frame.time);
    if (music.section.climax) climaxes.push(frame.time);
    const moment = updateFunDirector(director, music, frame.time);
    if (moment) moments.push({ t: frame.time, ...moment });
  }
  return { moments, climaxes };
}
/** Scale a track's loudness over time: [[seconds, gain], ...], linear between points. */
function shape(track, points) {
  const out = track.samples;
  for (let i = 0; i < out.length; i++) {
    const s = i / RATE;
    let g = points[points.length - 1][1];
    for (let p = 1; p < points.length; p++) {
      if (s < points[p][0]) {
        const [s0, g0] = points[p - 1];
        const [s1, g1] = points[p];
        g = s1 === s0 ? g1 : g0 + ((g1 - g0) * (s - s0)) / (s1 - s0);
        break;
      }
    }
    out[i] *= g;
  }
  return track;
}
{
  // Silence, a drumless drone and a steady groove get nothing at all.
  assert.equal(direct({ samples: new Float32Array(RATE * 10) }).moments.length, 0, "silence makes no moments");
  const drone = direct(makeTrack({ bpm: 120, seconds: 30, drums: false }));
  assert.equal(drone.moments.length, 0, "a steady drone makes no moments");
  const groove = direct(makeTrack({ bpm: 124, seconds: 60 }));
  assert.equal(groove.moments.length, 0, `a steady groove makes no moments (got ${groove.moments.map((m) => (m.t / 1000).toFixed(1))})`);

  // A breakdown (drums and bass out) and drop: the drop, then (while it keeps
  // going) a follow-up every SUSTAIN_BARS bars. (The drums alone coming back
  // over a steady bass isn't a climax: in training those were false alarms.)
  const dropSong = direct(makeTrack({ bpm: 124, seconds: 44, drumsOff: [16, 28], bassOff: [16, 28] }));
  const dropList = dropSong.moments.map((m) => m.reason + "@" + (m.t / 1000).toFixed(1)).join(" ");
  const drop = dropSong.moments[0];
  assert.ok(drop && drop.reason === "drop" && drop.t >= 28000 && drop.t < 29100, `drop song: ${dropList}`);
  assert.ok(dropSong.moments.slice(1).every((m) => m.reason === "sustain"), `drop song: ${dropList}`);

  // An EDM-style drop: the build strips out the bass and drums under a riser;
  // the drop is the bass landing. Nothing during the build, the drop as the
  // bass lands, then a fresh animation every bar, up to 16.
  // An early drop: an 8 s intro with no beat or bass, then everything lands.
  // That counts (the bass beats anything earlier in the song by far), but a
  // song whose beat starts right away has nothing to fire on.
  {
    const early = direct(makeTrack({ bpm: 124, seconds: 24, drumsOff: [0, 7.74], bassOff: [0, 7.74], riser: [4, 7.74] }));
    const list = early.moments.map((m) => m.reason + "@" + (m.t / 1000).toFixed(2)).join(" ");
    assert.ok(early.moments.length > 0 && early.moments[0].reason === "drop", `early drop fires: ${list}`);
    assert.ok(early.moments[0].t >= 7740 && early.moments[0].t < 8300, `early drop lands with the bass: ${list}`);
    const straightIn = direct(makeTrack({ bpm: 124, seconds: 24 }));
    assert.equal(straightIn.moments.length, 0, "a song that starts on the beat has no early drop");
    console.log(`  early drop: lands ${Math.round(early.moments[0].t - 7740)} ms after the bass arrives at 7.74 s; songs that open on the beat: none`);
  }

  // Song changes, restarts and seeks: nothing from before carries over. Two
  // songs back to back, each with its drop 28 s in; the second drop lands only
  // 36 s after the first (inside the 40 s gap between climaxes), so it fires
  // only because the track change cleared it. A seek in the middle of a drop
  // ends that run and clears the cooldown too.
  {
    const a = makeTrack({ bpm: 124, seconds: 36, drumsOff: [16, 28], bassOff: [16, 28] });
    const b = makeTrack({ bpm: 124, seconds: 36, drumsOff: [16, 28], bassOff: [16, 28], seed: 9 });
    const samples = new Float32Array(a.samples.length + b.samples.length);
    samples.set(a.samples);
    samples.set(b.samples, a.samples.length);
    const play = (events) => {
      const engine = new MusicEngine();
      const director = createFunDirectorState(0);
      const moments = [];
      const pending = [...events];
      for (const frame of analyzePcm(samples, RATE, { jitterMs: 2, seed: 5 })) {
        while (pending.length && frame.time >= pending[0].at) engine[pending.shift().call]();
        const moment = updateFunDirector(director, engine.update(frame.bands, frame.time), frame.time);
        if (moment) moments.push({ t: frame.time, ...moment });
      }
      return moments;
    };
    const describe = (moments) => moments.map((m) => m.reason + "@" + (m.t / 1000).toFixed(1)).join(" ");
    const announced = play([{ at: 36000, call: "newSong" }]);
    const drops = announced.filter((m) => m.reason === "drop");
    assert.ok(drops.length === 2 && drops[1].t >= 64000 && drops[1].t < 65200, `the next song's drop fires: ${describe(announced)}`);
    assert.ok(!announced.some((m) => m.t >= 36000 && m.t < 64000), `the old song's run stops at the change: ${describe(announced)}`);
    const seeked = play([{ at: 33000, call: "seek" }, { at: 36000, call: "newSong" }]);
    assert.ok(!seeked.some((m) => m.t >= 33000 && m.t < 64000), `a seek ends the run: ${describe(seeked)}`);
    console.log(`  song change: next song's drop at ${(drops[1].t / 1000).toFixed(1)} s (36 s after the last); a seek ends the run`);
  }

  {
    const bar = (4 * 60000) / 124;
    const edm = direct(makeTrack({ bpm: 124, seconds: 70, drumsOff: [20, 37], bassOff: [20, 37], riser: [27, 37] }));
    const list = edm.moments.map((m) => m.reason + "@" + (m.at / 1000).toFixed(2)).join(" ");
    // 33 s of steady drop at a bar (1.94 s) a GIF: the drop plus follow-ups in
    // 4-bar phrases, capped at 16 in all.
    assert.equal(edm.moments.length, SUSTAIN_MAX, `EDM drop: ${list}`);
    const [first, ...rest] = edm.moments;
    // The bass returns on the downbeat at 37.02 s.
    assert.ok(first.reason === "drop" && first.t >= 37000 && first.t < 37400, `EDM drop lands: ${list}`);
    let previous = first.at;
    for (const m of rest) {
      assert.equal(m.reason, "sustain", list);
      assert.ok(Math.abs(m.at - previous - SUSTAIN_BARS * bar) < 80, `follow-up every ${SUSTAIN_BARS} bars: ${list}`);
      assert.ok(Math.abs(m.holdMs - bar * SUSTAIN_BARS) < 80, "each stays until the next takes over");
      previous = m.at;
    }
    report.push(`bass drop: lands ${Math.round(first.t - 37024)} ms after the bass returns; follow-ups every ${((rest[0].at - first.at) / 1000).toFixed(2)} s (${SUSTAIN_BARS} bars = ${((SUSTAIN_BARS * bar) / 1000).toFixed(2)} s), ${edm.moments.length} in all`);
  }

  // A song that swells and breaks open (a quiet verse, a rise, then the full
  // band at once): one moment, right on the break.
  const swell = (drums) =>
    direct(shape(makeTrack({ bpm: 96, seconds: 50, drums, seed: 11 }), [[0, 0.25], [20, 0.25], [34, 0.45], [34.001, 1], [50, 1]]));
  // Without drums there's no steady groove, so the song-type gate keeps
  // the whole song quiet: in training, mellow songs' swells were misfires.
  assert.equal(swell(false).moments.length, 0, "an orchestral swell (no groove) makes no moments");
  for (const [label, drums] of [["band", true]]) {
    const song = swell(drums);
    assert.equal(song.moments.length, 1, `${label} swell moments: ${song.moments.map((m) => m.reason + "@" + (m.t / 1000).toFixed(2))}`);
    const release = song.moments[0];
    assert.ok(release.reason === "release" && release.t >= 34000 && release.t < 34350, `${label} release at ${release.t}`);
    report.push(`climax: ${label} swell breaks at 34.0 s, Fun Mode fires ${Math.round(release.t - 34000)} ms later`);
  }
  // Just getting louder, gradually, isn't a climax.
  const gradual = direct(shape(makeTrack({ bpm: 96, seconds: 50, seed: 11 }), [[0, 0.3], [20, 0.3], [45, 1], [50, 1]]));
  assert.equal(gradual.moments.length, 0, `a gradual crescendo makes no moments (got ${gradual.moments.map((m) => (m.t / 1000).toFixed(1))})`);
  report.push(`director: steady songs 0 moments; drop song: drop ${Math.round(drop.t - 28000)} ms after the bass and drums return, then ${dropSong.moments.length - 1} follow-up(s); gradual crescendo 0`);
}

// 9. Fun Mode's GIFs play in time: each loop spans whole beats, within a
// believable speed change, and its hit point lands on the beat.
{
  const { chooseBeatsPerLoop, loopPosition, frameAt, makeTimeline, MIN_RATE, MAX_RATE } = require("/tmp/vizjam-regression/funMode/beatSync.js");
  // The seven picked GIFs' loop lengths (ms).
  const loops = { "drop-reaction-1": 4250, "drop-reaction-2": 3140, "crowd-jump": 740, "head-bob-1": 870, "head-bob-2": 4540, "dance-loop": 6470, "metal-headbang": 500 };
  const tempos = [80, 95, 110, 124, 140, 160, 174];
  let synced = 0, total = 0;
  for (const [name, loopMs] of Object.entries(loops)) {
    for (const bpm of tempos) {
      total++;
      const pick = chooseBeatsPerLoop(loopMs, 60000 / bpm);
      if (!pick) continue;
      synced++;
      assert.ok(pick.rate >= MIN_RATE && pick.rate <= MAX_RATE, `${name} at ${bpm}: rate ${pick.rate}`);
      assert.ok(Math.abs(pick.beats * (60000 / bpm) * pick.rate - loopMs) < 1e-6, "rate makes the loop span whole beats");
    }
  }
  assert.equal(synced, total, `every GIF syncs at every tempo (${synced}/${total})`);
  // On every 'beats'-th beat the loop is at its hit point; halfway through, halfway.
  for (const beatAt of [0, 0.3]) {
    for (const k of [0, 1, 2, 5]) {
      const p = loopPosition({ beatsElapsed: k * 4, beats: 4, elapsedMs: 0, loopMs: 1000, beatAt });
      assert.ok(Math.abs(p - beatAt) < 1e-9, `hit point on beat ${k * 4}: ${p}`);
    }
    assert.ok(Math.abs(loopPosition({ beatsElapsed: 2, beats: 4, elapsedMs: 0, loopMs: 1000, beatAt }) - ((beatAt + 0.5) % 1)) < 1e-9);
  }
  // Without a beat, it plays at its own speed.
  assert.ok(Math.abs(loopPosition({ beatsElapsed: null, beats: null, elapsedMs: 1250, loopMs: 1000 }) - 0.25) < 1e-9);
  // Frames are found by time, including uneven frame lengths.
  const tl = makeTimeline([100, 300, 100, 0]);
  assert.equal(tl.total, 600);
  assert.deepEqual([0, 0.1, 0.2, 0.6, 0.7, 0.99].map((p) => frameAt(tl, p)), [0, 0, 1, 1, 2, 3]);
  report.push(`beat-synced GIFs: ${synced}/${total} GIF-tempo pairs lock to whole beats within ${MIN_RATE}-${MAX_RATE}x speed`);
}

// ---- light rings: once the beat is locked in a steady groove, a ring on
// (nearly) every beat and never between beats.
{
  const track = makeTrack({ bpm: 120, seconds: 30 });
  const engine = new MusicEngine();
  let beats = 0, ringed = 0, off = 0, rings = 0, beatHadRing = false, started = false;
  for (const frame of analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 7 })) {
    const s = engine.update(frame.bands, frame.time);
    if (frame.time < 12000 || !s.beat.locked) continue;
    if (s.ring.fired) {
      rings++;
      beatHadRing = true;
      const since = frame.time - s.beat.lastAt, p = 60000 / s.beat.bpm;
      if (Math.min(since, p - since) / p > 0.2) off++;
    }
    if (s.beat.isBeat) { if (started) { beats++; if (beatHadRing) ringed++; } started = true; beatHadRing = s.ring.fired; }
  }
  assert.ok(ringed / beats > 0.9, `rings on ${ringed}/${beats} beats`);
  assert.equal(off, 0, `${off} of ${rings} rings fell between beats`);
  report.push(`light rings: on ${ringed}/${beats} beats of a steady groove, none between beats`);
}

// ---- slow frame rates: with catch-up analysis between frames, a busy or
// GPU-less machine at 10-12 fps still finds the right tempo (without it, fast
// songs locked to half speed).
{
  const cases = [];
  for (const fps of [12, 10]) {
    for (const bpm of [128, 140, 150]) {
      const log = run(makeTrack({ bpm, seconds: 30 }), { frameMs: 1000 / fps, jitterMs: 6 * (60 / fps), catchUp: true });
      const end = log[log.length - 1];
      assert.ok(end.locked && within(end.bpm, bpm, bpm * 0.03), `${bpm} BPM at ${fps} fps locked to ${end.bpm.toFixed(1)}`);
      cases.push(`${bpm}@${fps}fps`);
    }
  }
  report.push(`slow frame rates: right tempo with catch-up at ${cases.join(", ")}`);
}

// Whole-song training takes: record a song the way the training dock does,
// export it, load it back and score it. The drop marked at 28 s is a hit and
// nothing else fires, so the score shows no misfires.
{
  const { TakeRecorder, takeToJson, TAKE_SAMPLE_RATE } = require("/tmp/vizjam-regression/funMode/songTake.js");
  const { loadTake, replay, score } = require("./song-eval.cjs");
  const track = makeTrack({ bpm: 124, seconds: 44, drumsOff: [16, 28], bassOff: [16, 28] });
  const song = { title: "Test Drop", artists: "Synth", durationS: 44 };
  const take = new TakeRecorder(0, song, 0);
  // Audio arrives in 4096-sample chunks, frames from the band analysis.
  for (let i = 0; i + 4096 <= track.samples.length; i += 4096) {
    take.addAudio(track.samples.subarray(i, i + 4096), RATE, ((i + 4096) / RATE) * 1000);
  }
  for (const frame of analyzePcm(track.samples, RATE, { jitterMs: 2, seed: 5 })) take.addFrame(frame.time, frame.bands, null);
  take.mark(28300, "wait-for-it.webp");
  assert.ok(take.isComplete(43000), "a take heard start to finish is complete");
  assert.ok(!new TakeRecorder(0, song, 9000).isComplete(43000), "a take that started 9 s in is not");
  const broken = new TakeRecorder(0, song, 0);
  broken.broken = true;
  assert.ok(!broken.isComplete(43000), "a take with a jump in it is not");
  const finished = take.finish("test", 43000);
  const file = require("path").join(require("os").tmpdir(), "vizjam-song-test.json");
  const writeAndScore = async () => {
    require("fs").writeFileSync(file, await takeToJson(finished));
    const loaded = loadTake(file);
    const seconds = (Buffer.from(loaded.audioWav, "base64").length - 44) / 2 / TAKE_SAMPLE_RATE;
    assert.ok(Math.abs(seconds - 44) < 0.2, `take audio is ${seconds.toFixed(2)} s`);
    assert.equal(loaded.times.length, finished.frameTimes.length);
    const mods = { eng: require("/tmp/vizjam-regression/audio/engine.js"), dir: require("/tmp/vizjam-regression/funMode/director.js") };
    const r = score(loaded, replay(loaded, mods));
    assert.ok(r.hits === 1 && r.misfires === 0 && r.missed === 0, `take scored ${JSON.stringify(r)}`);
    console.log(`  song take: ${loaded.times.length} frames, ${seconds.toFixed(1)} s of audio; drop hit ${Math.round(r.lagMs[0])} ms from the mark, no misfires`);
  };
  report.push("song takes: round trip checked below");
  module.exports.pending = writeAndScore();
}

console.log("Music engine tests passed.\n  " + report.join("\n  "));
