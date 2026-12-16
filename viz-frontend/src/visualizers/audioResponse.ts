// Spectrum helpers for visualizers. Levels come from the music engine.

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

/** Read the 25-band spectrum at a position 0..1, interpolating between bands. */
export function sampleSpectrum(spectrum: number[], progress: number): number {
  const position = clamp(progress) * (spectrum.length - 1);
  const index = Math.floor(position);
  const mix = position - index;
  const next = Math.min(spectrum.length - 1, index + 1);
  return spectrum[index] * (1 - mix) + spectrum[next] * mix;
}
