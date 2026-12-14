const assert = require("node:assert/strict");
const { validateMetadata } = require("/tmp/vizjam-regression/metadataValidation.js");
const { getAudioResponse } = require("/tmp/vizjam-regression/visualizers/audioResponse.js");
const { getArtRegions, getPlayerLayout } = require("/tmp/vizjam-regression/screenLayout.js");
const { shouldStageArtwork } = require("/tmp/vizjam-regression/screenMetadataState.js");
const { createFunDirectorState, updateFunDirector } = require("/tmp/vizjam-regression/funMode/director.js");

assert.equal(validateMetadata("take the wheel", "GRAHAM", 95).valid, true);
assert.equal(validateMetadata("pe", "Masego 2:47", 47).valid, false);
assert.equal(validateMetadata("1Gotlt", "Ogi", 66).valid, false);
const cleaned = validateMetadata("Traffic", "Musicvideo + GRAHAM", 93);
assert.equal(cleaned.valid, true);
assert.equal(cleaned.artists, "GRAHAM");
const repeatedLowConfidence = validateMetadata("HOMETOWNHERO", "Oblé Reed", 54);
assert.equal(repeatedLowConfidence.valid, true);
assert.equal(repeatedLowConfidence.requiredSamples, 4);
const leadingPlayerGlyph = validateMetadata("7 a thousand years", "Christina Perri", 91);
assert.equal(leadingPlayerGlyph.valid, true);
assert.equal(leadingPlayerGlyph.title, "a thousand years");
assert.equal(validateMetadata("7 Years", "Lukas Graham", 91).title, "7 Years");
assert.deepEqual(
  getArtRegions(getPlayerLayout(720, 1080), 720, 1080).map((region) => region.id),
  ["center"]
);
assert.ok(
  getArtRegions(getPlayerLayout(1280, 936), 1280, 936)
    .some((region) => region.id === "large-right")
);
assert.equal(shouldStageArtwork(false, ""), false);
assert.equal(shouldStageArtwork(true, ""), true);
assert.equal(shouldStageArtwork(false, "beside of me\nnimino"), true);

const funFrame = (primary, bassBody, mids, highs) => Object.fromEntries(
  Array.from({ length: 25 }, (_, index) => [
    "bucket" + (index + 1),
    index < 2 ? primary : index < 6 ? bassBody : index < 17 ? mids : highs,
  ])
);
const restingFunFrame = funFrame(4, 3, 3, 3);
const warmDirector = (state) => {
  for (let time = 0; time <= 4000; time += 100) {
    assert.equal(updateFunDirector(state, restingFunFrame, time), null);
  }
};
const addTempoPulses = (state, interval, count = 5) => {
  for (let pulse = 0; pulse < count; pulse += 1) {
    const at = 4200 + pulse * interval;
    updateFunDirector(state, funFrame(24, 14, 14, 14), at);
    updateFunDirector(state, restingFunFrame, at + 90);
  }
};

const quietState = createFunDirectorState(0);
for (let time = 0; time <= 20000; time += 100) {
  assert.equal(updateFunDirector(quietState, restingFunFrame, time), null);
}
const steadyLoudState = createFunDirectorState(0);
for (let time = 0; time <= 20000; time += 100) {
  assert.equal(updateFunDirector(steadyLoudState, funFrame(55, 35, 30, 25), time), null);
}

const bassState = createFunDirectorState(0);
warmDirector(bassState);
addTempoPulses(bassState, 500);
updateFunDirector(bassState, restingFunFrame, 6600);
const bassMoment = updateFunDirector(bassState, funFrame(90, 18, 12, 8), 6700);
assert.equal(bassMoment?.kind, "bass");
assert.equal(bassMoment?.tempoBpm, 120);
assert.ok(bassMoment?.bassLevel >= 35);

const masteredBassState = createFunDirectorState(0);
warmDirector(masteredBassState);
addTempoPulses(masteredBassState, 500);
updateFunDirector(masteredBassState, restingFunFrame, 6600);
const masteredBassMoment = updateFunDirector(masteredBassState, funFrame(50, 18, 60, 30), 6700);
assert.equal(masteredBassMoment?.kind, "bass");
assert.ok(masteredBassState.telemetry.bassDominance >= 0.72);
assert.ok(masteredBassState.telemetry.bassDominance < 1);

const grooveState = createFunDirectorState(0);
warmDirector(grooveState);
let grooveMoment = null;
for (let pulse = 0; pulse < 5; pulse += 1) {
  const at = 23000 + pulse * 500;
  grooveMoment ||= updateFunDirector(grooveState, funFrame(24, 14, 14, 14), at);
  updateFunDirector(grooveState, restingFunFrame, at + 90);
}
assert.equal(grooveMoment?.kind, "dance");
assert.equal(grooveMoment?.reason, "groove");
assert.ok(grooveMoment?.bassLevel < 30);

const slowBassState = createFunDirectorState(0);
warmDirector(slowBassState);
addTempoPulses(slowBassState, 1000, 4);
updateFunDirector(slowBassState, restingFunFrame, 8100);
const slowBassMoment = updateFunDirector(slowBassState, funFrame(90, 18, 12, 8), 8200);
assert.equal(slowBassState.tempoBpm, 60);
assert.equal(slowBassMoment, null);

const lowBassHighState = createFunDirectorState(0);
warmDirector(lowBassHighState);
addTempoPulses(lowBassHighState, 500);
let lowBassHighMoment = null;
for (let pulse = 0; pulse < 3; pulse += 1) {
  const at = 6700 + pulse * 220;
  lowBassHighMoment ||= updateFunDirector(lowBassHighState, funFrame(15, 10, 15, 70), at);
  updateFunDirector(lowBassHighState, restingFunFrame, at + 90);
}
assert.equal(lowBassHighMoment, null);

const rapidState = createFunDirectorState(0);
warmDirector(rapidState);
addTempoPulses(rapidState, 500);
let rapidMoment = null;
for (let pulse = 0; pulse < 3; pulse += 1) {
  const at = 6700 + pulse * 220;
  rapidMoment ||= updateFunDirector(rapidState, funFrame(32, 14, 18, 70), at);
  updateFunDirector(rapidState, restingFunFrame, at + 90);
}
assert.equal(rapidMoment?.kind, "high-energy");
assert.equal(rapidMoment?.reason, "fast-pace");
assert.ok(rapidMoment?.tempoBpm >= 110);
assert.ok(rapidMoment?.bassLevel >= 28);

const ordinaryGrooveState = createFunDirectorState(0);
warmDirector(ordinaryGrooveState);
ordinaryGrooveState.lastDanceAt = 70000;
let ordinaryCuteMoment = null;
for (let pulse = 0; pulse < 90; pulse += 1) {
  const at = 4200 + pulse * 667;
  const moment = updateFunDirector(ordinaryGrooveState, funFrame(24, 14, 14, 14), at);
  if (moment?.kind === "cute") ordinaryCuteMoment = moment;
  updateFunDirector(ordinaryGrooveState, restingFunFrame, at + 90);
}
assert.equal(ordinaryCuteMoment, null);

const brightCuteState = createFunDirectorState(0);
for (let time = 0; time <= 60000; time += 100) {
  assert.equal(updateFunDirector(brightCuteState, restingFunFrame, time), null);
}
brightCuteState.lastDanceAt = 70000;
const brightCuteMoment = updateFunDirector(
  brightCuteState,
  funFrame(16, 8, 10, 34),
  60100
);
assert.equal(brightCuteMoment?.kind, "cute");
assert.equal(brightCuteMoment?.reason, "bright-sparkle");
assert.ok(brightCuteMoment?.bassLevel < 28);

const sparseCuteState = createFunDirectorState(0);
for (let time = 0; time <= 60000; time += 100) {
  assert.equal(updateFunDirector(sparseCuteState, restingFunFrame, time), null);
}
sparseCuteState.lastDanceAt = 70000;
const sparseFrame = Object.fromEntries(
  Array.from({ length: 25 }, (_, index) => [
    "bucket" + (index + 1),
    index >= 8 && index <= 12 ? 45 : 3,
  ])
);
const sparseCuteMoment = updateFunDirector(sparseCuteState, sparseFrame, 60100);
assert.equal(sparseCuteMoment?.kind, "cute");
assert.equal(sparseCuteMoment?.reason, "sparse-melody");

const frame = (active, level) => Object.fromEntries(
  Array.from({ length: 25 }, (_, index) => [
    "bucket" + (index + 1),
    active.includes(index) ? level : 0,
  ])
);
for (let index = 0; index < 30; index += 1) getAudioResponse(frame([], 0));
let bass;
for (let index = 0; index < 8; index += 1) bass = getAudioResponse(frame([0, 1, 2, 3, 4, 5, 6], 18));
assert.ok(bass.bass > 0.45 && bass.bass > bass.mids + 0.35);
assert.ok(bass.transient > 0.05);
for (let index = 0; index < 45; index += 1) getAudioResponse(frame([], 0));
let highs;
for (let index = 0; index < 8; index += 1) highs = getAudioResponse(frame([17, 18, 19, 20, 21, 22, 23, 24], 18));
assert.ok(highs.highs > 0.45 && highs.highs > highs.mids + 0.35);

console.log("Regression smoke tests passed.");
