// Offline stand-in for the browser's AnalyserNode: turns PCM samples into the
// same 25-band frames the live app feeds the music engine. Used by the engine
// tests (and usable for replaying recordings).
import { computeBands, BUCKET_COUNT } from "./buckets";

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle), wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

export interface BandFrame {
  /** Milliseconds from the start of the samples. */
  time: number;
  bands: number[];
}

/**
 * Analyse PCM like AnalyserNode (Blackman window, dB magnitudes, no smoothing)
 * every ~frameMs, optionally with frame-timing jitter like requestAnimationFrame.
 */
export function analyzePcm(
  samples: Float32Array,
  sampleRate: number,
  options: { fftSize?: number; frameMs?: number; jitterMs?: number; seed?: number } = {}
): BandFrame[] {
  const fftSize = options.fftSize ?? 2048;
  const frameMs = options.frameMs ?? 1000 / 60;
  const jitter = options.jitterMs ?? 0;
  let seed = options.seed ?? 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const window = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    const x = i / fftSize;
    window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
  }
  const frames: BandFrame[] = [];
  const db = new Float32Array(fftSize / 2);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const duration = (samples.length / sampleRate) * 1000;
  for (let t = (fftSize / sampleRate) * 1000; t < duration; t += frameMs + (random() - 0.5) * 2 * jitter) {
    const end = Math.floor((t / 1000) * sampleRate);
    for (let i = 0; i < fftSize; i++) {
      re[i] = (samples[end - fftSize + i] || 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < fftSize / 2; k++) {
      const magnitude = Math.hypot(re[k], im[k]) / fftSize;
      db[k] = magnitude > 0 ? 20 * Math.log10(magnitude) : -Infinity;
    }
    const bands = computeBands(db, sampleRate, fftSize);
    frames.push({ time: t, bands: Array.from({ length: BUCKET_COUNT }, (_, i) => bands[`bucket${i + 1}`]) });
  }
  return frames;
}
