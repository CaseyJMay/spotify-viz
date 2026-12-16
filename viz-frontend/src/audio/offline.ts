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

/**
 * One AnalyserNode-style spectrum (Blackman window, dB magnitudes, no
 * smoothing) of the `fftSize` samples ending just before index `end`.
 * Scratch buffers are passed in so live use allocates nothing per frame.
 */
export class PcmSpectrum {
  readonly db: Float32Array;
  private window: Float64Array;
  private re: Float64Array;
  private im: Float64Array;

  constructor(readonly fftSize = 2048) {
    this.window = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      const x = i / fftSize;
      this.window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
    }
    this.db = new Float32Array(fftSize / 2);
    this.re = new Float64Array(fftSize);
    this.im = new Float64Array(fftSize);
  }

  analyse(samples: ArrayLike<number>, end: number): Float32Array {
    const { fftSize, re, im, window, db } = this;
    for (let i = 0; i < fftSize; i++) {
      re[i] = (samples[end - fftSize + i] || 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < fftSize / 2; k++) {
      const magnitude = Math.hypot(re[k], im[k]) / fftSize;
      db[k] = magnitude > 0 ? 20 * Math.log10(magnitude) : -Infinity;
    }
    return db;
  }
}

/**
 * When animation frames come slowly (a busy or GPU-less machine), the music
 * engine would only see one snapshot of the sound per frame and miss short
 * hits in between. These are the extra moments to analyse between the last
 * frame and this one, about every `hopMs`, so it sees the music at a steady
 * rate whatever the frame rate. Empty at normal frame rates.
 */
export const CATCH_UP_HOP_MS = 1000 / 60;
export function catchUpTimes(lastAt: number, now: number, maxSpanMs: number, hopMs = CATCH_UP_HOP_MS): number[] {
  const gap = now - lastAt;
  if (lastAt <= 0 || gap < hopMs * 1.6 || gap > maxSpanMs) return [];
  const steps = Math.round(gap / hopMs) - 1;
  const times: number[] = [];
  for (let k = 1; k <= steps; k++) times.push(lastAt + (gap * k) / (steps + 1));
  return times;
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
  options: { fftSize?: number; frameMs?: number; jitterMs?: number; seed?: number; catchUp?: boolean } = {}
): BandFrame[] {
  const fftSize = options.fftSize ?? 2048;
  const spectrum = new PcmSpectrum(fftSize);
  const frameMs = options.frameMs ?? 1000 / 60;
  const jitter = options.jitterMs ?? 0;
  let seed = options.seed ?? 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const frames: BandFrame[] = [];
  const duration = (samples.length / sampleRate) * 1000;
  const frameAt = (t: number) => {
    const db = spectrum.analyse(samples, Math.floor((t / 1000) * sampleRate));
    const bands = computeBands(db, sampleRate, fftSize);
    frames.push({ time: t, bands: Array.from({ length: BUCKET_COUNT }, (_, i) => bands[`bucket${i + 1}`]) });
  };
  let last = 0;
  for (let t = (fftSize / sampleRate) * 1000; t < duration; t += frameMs + (random() - 0.5) * 2 * jitter) {
    if (options.catchUp) for (const between of catchUpTimes(last, t, 330)) frameAt(between);
    frameAt(t);
    last = t;
  }
  return frames;
}
