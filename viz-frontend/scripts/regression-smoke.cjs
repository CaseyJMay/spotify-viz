const assert = require("node:assert/strict");
const { validateMetadata } = require("/tmp/vizjam-regression/metadataValidation.js");
const { getArtRegions, getPlayerLayout } = require("/tmp/vizjam-regression/screenLayout.js");
const { shouldStageArtwork } = require("/tmp/vizjam-regression/screenMetadataState.js");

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

// The music engine and the Fun Mode director it drives have their own
// tests with synthesized tracks: scripts/engine-test.cjs.
const pending = require("./engine-test.cjs").pending ?? Promise.resolve();

pending.then(
  () => console.log("Regression smoke tests passed."),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
