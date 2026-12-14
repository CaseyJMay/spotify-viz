import type { Bands } from "../types";

export interface AudioResponse {
  spectrum: number[];
  bass: number;
  mids: number;
  highs: number;
  amplitude: number;
  transient: number;
  flux: number;
}

const BAND_COUNT = 25;
const envelope = Array.from({ length: BAND_COUNT }, () => 0);
const previous = Array.from({ length: BAND_COUNT }, () => 0);
const peak = Array.from({ length: BAND_COUNT }, () => 14);
let previousAmplitude = 0;
let transientEnvelope = 0;

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function average(values: number[], start: number, end: number): number {
  let total = 0;
  for (let index = start; index <= end; index += 1) total += values[index] || 0;
  return total / (end - start + 1);
}

export function getAudioResponse(bands: Bands): AudioResponse {
  let positiveFlux = 0;

  for (let index = 0; index < BAND_COUNT; index += 1) {
    const raw = Math.max(0, bands["bucket" + (index + 1)] || 0);
    peak[index] = Math.max(raw, peak[index] * 0.9994, 10);
    const normalized = clamp(Math.pow(raw / Math.max(8, peak[index] * 0.72), 0.72));
    const speed = normalized > envelope[index] ? 0.3 : 0.075;
    envelope[index] += (normalized - envelope[index]) * speed;
    positiveFlux += Math.max(0, envelope[index] - previous[index]);
    previous[index] = envelope[index];
  }

  const bass = average(envelope, 0, 6);
  const mids = average(envelope, 7, 16);
  const highs = average(envelope, 17, 24);
  const amplitude = bass * 0.43 + mids * 0.37 + highs * 0.2;
  const onset = clamp((amplitude - previousAmplitude) * 4.8 + positiveFlux * 0.85);
  transientEnvelope = onset > transientEnvelope
    ? transientEnvelope + (onset - transientEnvelope) * 0.52
    : transientEnvelope * 0.9;
  previousAmplitude = amplitude;

  return {
    spectrum: [...envelope],
    bass,
    mids,
    highs,
    amplitude,
    transient: transientEnvelope,
    flux: clamp(positiveFlux * 1.5),
  };
}

export function sampleSpectrum(spectrum: number[], progress: number): number {
  const position = clamp(progress) * (spectrum.length - 1);
  const index = Math.floor(position);
  const mix = position - index;
  const next = Math.min(spectrum.length - 1, index + 1);
  return spectrum[index] * (1 - mix) + spectrum[next] * mix;
}
