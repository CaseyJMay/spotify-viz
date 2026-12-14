import type { Bands } from "../types";
import type { FunAssetKind } from "./assets";

interface LevelPoint {
  timestamp: number;
  value: number;
}

export interface FunMoment {
  kind: FunAssetKind;
  intensity: number;
  reason: "bass-hit" | "drop" | "fast-pace" | "groove" | "bright-sparkle" | "sparse-melody";
  tempoBpm: number;
  bassLevel: number;
}

export interface FunDirectorState {
  startedAt: number;
  updatedAt: number;
  lastMomentAt: number;
  lastBassAt: number;
  lastDanceAt: number;
  lastCuteAt: number;
  previousSpectrum: number[];
  previousEnergy: number;
  previousHighs: number;
  energyBaseline: number;
  highBaseline: number;
  fluxBaseline: number;
  samples: number;
  bassArmed: boolean;
  lastBassPeak: number;
  primaryBassHistory: LevelPoint[];
  highHits: number[];
  beatHits: number[];
  tempoBpm: number;
  telemetry: FunDirectorTelemetry;
}

export interface FunDirectorTelemetry {
  primaryBass: number;
  bassRiseFactor: number;
  bassDominance: number;
  energy: number;
  activeBucketCount: number;
  beatOnset: boolean;
  bassAmplitudeOk: boolean;
  bassRiseOk: boolean;
  bassDominanceOk: boolean;
}


const GLOBAL_COOLDOWN_MS = 4800;
const BASS_COOLDOWN_MS = 6500;
const DANCE_INTERVAL_MS = 22000;
const CUTE_INTERVAL_MS = 60000;
const WARMUP_MS = 3500;
const BASS_HISTORY_MS = 150;
const MIN_BASS_AMPLITUDE = 30;
const MIN_HIGH_ENERGY_BASS = 28;
const MIN_BASS_RISE_FACTOR = 1.35;
const MIN_BASS_DOMINANCE = 0.72;
const MIN_BASS_TEMPO_BPM = 72;
const MIN_HIGH_ENERGY_TEMPO_BPM = 110;
const BASS_DROP_FRACTION = 0.6;

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function values(bands: Bands): number[] {
  return Array.from({ length: 25 }, (_, index) =>
    Math.max(0, bands["bucket" + (index + 1)] || 0)
  );
}

function averageRange(spectrum: number[], start: number, end: number): number {
  let total = 0;
  for (let index = start; index <= end; index += 1) total += spectrum[index] || 0;
  return total / (end - start + 1);
}

function maxRange(spectrum: number[], start: number, end: number): number {
  let maximum = 0;
  for (let index = start; index <= end; index += 1) {
    maximum = Math.max(maximum, spectrum[index] || 0);
  }
  return maximum;
}

function keepRecent(hits: number[], now: number, windowMs: number): number[] {
  return hits.filter((hitAt) => now - hitAt <= windowMs);
}

function pushDistinct(hits: number[], now: number, minGapMs: number): void {
  if (!hits.length || now - hits[hits.length - 1] >= minGapMs) hits.push(now);
}

function median(numbers: number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) * 0.5;
}

function estimateTempo(hitTimes: number[]): number {
  if (hitTimes.length < 4) return 0;
  const intervals: number[] = [];
  for (let index = 1; index < hitTimes.length; index += 1) {
    const interval = hitTimes[index] - hitTimes[index - 1];
    if (interval >= 240 && interval <= 1200) intervals.push(interval);
  }
  if (intervals.length < 3) return 0;
  const center = median(intervals);
  const consistent = intervals.filter((interval) =>
    Math.abs(interval - center) <= center * 0.32
  );
  if (consistent.length < 3) return 0;
  let bpm = 60000 / median(consistent);
  if (bpm > 220) bpm *= 0.5;
  return Math.round(bpm);
}

function clearTransientHits(state: FunDirectorState): void {
  state.highHits = [];
}

export function createFunDirectorState(now: number): FunDirectorState {
  return {
    startedAt: now,
    updatedAt: now,
    lastMomentAt: now,
    lastBassAt: now - BASS_COOLDOWN_MS,
    lastDanceAt: now,
    lastCuteAt: now,
    previousSpectrum: Array.from({ length: 25 }, () => 0),
    previousEnergy: 0,
    previousHighs: 0,
    energyBaseline: 0,
    highBaseline: 0,
    fluxBaseline: 4,
    samples: 0,
    bassArmed: true,
    lastBassPeak: 0,
    primaryBassHistory: [],
    highHits: [],
    beatHits: [],
    tempoBpm: 0,
    telemetry: {
      primaryBass: 0,
      bassRiseFactor: 0,
      bassDominance: 0,
      energy: 0,
      activeBucketCount: 0,
      beatOnset: false,
      bassAmplitudeOk: false,
      bassRiseOk: false,
      bassDominanceOk: false,
    },
  };
}

export function updateFunDirector(
  state: FunDirectorState,
  bands: Bands,
  now: number
): FunMoment | null {
  if (Object.keys(bands).length === 0) return null;

  const elapsed = Math.max(0, Math.min(250, now - state.updatedAt));
  state.updatedAt = now;
  const spectrum = values(bands);
  const primaryBass = maxRange(spectrum, 0, 1);
  const nonBassPeak = maxRange(spectrum, 2, 24);
  const bass = averageRange(spectrum, 0, 5);
  const mids = averageRange(spectrum, 6, 16);
  const highs = averageRange(spectrum, 17, 24);
  const energy = bass * 0.42 + mids * 0.35 + highs * 0.23;
  const spectrumPeak = Math.max(...spectrum);
  const activeThreshold = Math.max(10, spectrumPeak * 0.42);
  const activeBucketCount = spectrum.filter((level) => level >= activeThreshold).length;

  const recentBass = state.primaryBassHistory.filter(
    (point) => now - point.timestamp <= BASS_HISTORY_MS
  );
  const recentBassMin = recentBass.length
    ? Math.min(...recentBass.map((point) => point.value))
    : primaryBass;
  const recentBassAverage = recentBass.length
    ? recentBass.reduce((total, point) => total + point.value, 0) / recentBass.length
    : primaryBass;
  const recentBassBaseline = Math.min(recentBassMin, recentBassAverage);
  const bassRiseFactor = recentBassBaseline > 0
    ? primaryBass / recentBassBaseline
    : 0;
  const bassDominance = nonBassPeak > 0
    ? primaryBass / nonBassPeak
    : Number.POSITIVE_INFINITY;

  state.primaryBassHistory = recentBass;
  state.primaryBassHistory.push({ timestamp: now, value: primaryBass });

  if (!state.bassArmed && primaryBass <= state.lastBassPeak * BASS_DROP_FRACTION) {
    state.bassArmed = true;
    state.lastBassPeak = 0;
  }

  if (state.samples === 0) {
    state.previousSpectrum = spectrum;
    state.previousEnergy = energy;
    state.previousHighs = highs;
    state.energyBaseline = energy;
    state.highBaseline = highs;
    state.samples = 1;
    return null;
  }

  let positiveFlux = 0;
  for (let index = 0; index < spectrum.length; index += 1) {
    positiveFlux += Math.max(0, spectrum[index] - state.previousSpectrum[index]);
  }
  positiveFlux /= spectrum.length;

  const energyRise = energy - state.previousEnergy;
  const highRise = highs - state.previousHighs;
  const energyStrength = energy / Math.max(6, state.energyBaseline);
  const highStrength = highs / Math.max(5, state.highBaseline);
  const beatOnset =
    energy >= 12 &&
    positiveFlux >= Math.max(5, state.fluxBaseline * 1.8) &&
    (energyRise >= 2 || highRise >= 4 || primaryBass >= MIN_HIGH_ENERGY_BASS);
  const highOnset =
    highs >= 22 &&
    highStrength >= 1.42 &&
    highRise >= Math.max(5, state.highBaseline * 0.34) &&
    positiveFlux >= Math.max(5, state.fluxBaseline * 1.55);

  state.beatHits = keepRecent(state.beatHits, now, 8000);
  state.highHits = keepRecent(state.highHits, now, 1100);
  if (beatOnset) pushDistinct(state.beatHits, now, 180);
  if (highOnset) pushDistinct(state.highHits, now, 115);
  state.tempoBpm = estimateTempo(state.beatHits);
  state.telemetry = {
    primaryBass,
    bassRiseFactor,
    bassDominance: Math.min(99, bassDominance),
    energy,
    activeBucketCount,
    beatOnset,
    bassAmplitudeOk: primaryBass >= MIN_BASS_AMPLITUDE,
    bassRiseOk: bassRiseFactor >= MIN_BASS_RISE_FACTOR,
    bassDominanceOk: bassDominance >= MIN_BASS_DOMINANCE,
  };

  const slowAlpha = 1 - Math.exp(-Math.max(1, elapsed) / 7000);
  state.energyBaseline += (energy - state.energyBaseline) * slowAlpha;
  state.highBaseline += (highs - state.highBaseline) * slowAlpha;
  state.fluxBaseline += (positiveFlux - state.fluxBaseline) * slowAlpha;
  state.previousSpectrum = spectrum;
  state.previousEnergy = energy;
  state.previousHighs = highs;
  state.samples += 1;

  const warmedUp = now - state.startedAt >= WARMUP_MS && state.samples >= 4;
  const globallyReady = now - state.lastMomentAt >= GLOBAL_COOLDOWN_MS;
  if (!warmedUp || !globallyReady) return null;

  const qualifiedBassPeak =
    primaryBass >= MIN_BASS_AMPLITUDE &&
    bassRiseFactor >= MIN_BASS_RISE_FACTOR &&
    bassDominance >= MIN_BASS_DOMINANCE &&
    state.bassArmed &&
    state.tempoBpm >= MIN_BASS_TEMPO_BPM &&
    now - state.lastBassAt >= BASS_COOLDOWN_MS;
  if (qualifiedBassPeak) {
    state.lastMomentAt = now;
    state.lastBassAt = now;
    state.bassArmed = false;
    state.lastBassPeak = primaryBass;
    clearTransientHits(state);
    return {
      kind: "bass",
      intensity: clamp((primaryBass - MIN_BASS_AMPLITUDE) / 75 + (bassRiseFactor - MIN_BASS_RISE_FACTOR) * 0.22),
      reason: "bass-hit",
      tempoBpm: state.tempoBpm,
      bassLevel: primaryBass,
    };
  }

  const rapidHighs =
    highOnset &&
    state.highHits.length >= 3 &&
    state.highHits[state.highHits.length - 1] - state.highHits[0] <= 1000;
  if (
    rapidHighs &&
    state.tempoBpm >= MIN_HIGH_ENERGY_TEMPO_BPM &&
    primaryBass >= MIN_HIGH_ENERGY_BASS
  ) {
    const hitCount = state.highHits.length;
    state.lastMomentAt = now;
    clearTransientHits(state);
    return {
      kind: "high-energy",
      intensity: clamp(0.55 + hitCount * 0.09 + (state.tempoBpm - 110) / 220),
      reason: "fast-pace",
      tempoBpm: state.tempoBpm,
      bassLevel: primaryBass,
    };
  }

  const qualifiedDrop =
    beatOnset &&
    state.tempoBpm >= 100 &&
    primaryBass >= MIN_BASS_AMPLITUDE &&
    positiveFlux >= Math.max(10, state.fluxBaseline * 2.3) &&
    energyStrength >= 1.55 &&
    highs / Math.max(1, (bass + mids) * 0.5) < 2.2;
  if (qualifiedDrop) {
    state.lastMomentAt = now;
    clearTransientHits(state);
    return {
      kind: "high-energy",
      intensity: clamp((energyStrength - 1) * 0.8 + positiveFlux / 160),
      reason: "drop",
      tempoBpm: state.tempoBpm,
      bassLevel: primaryBass,
    };
  }

  const brightSparkle =
    beatOnset &&
    highs >= 20 &&
    highStrength >= 1.25 &&
    highs >= bass * 1.2 &&
    primaryBass < MIN_HIGH_ENERGY_BASS &&
    energy <= 35;
  const sparseMelody =
    energy >= 6 &&
    energy <= 24 &&
    energyStrength >= 1.45 &&
    energyRise >= 2.2 &&
    positiveFlux >= Math.max(4, state.fluxBaseline * 1.35) &&
    spectrumPeak >= 16 &&
    activeBucketCount <= 7 &&
    primaryBass < MIN_HIGH_ENERGY_BASS;
  if (
    (brightSparkle || sparseMelody) &&
    now - state.lastCuteAt >= CUTE_INTERVAL_MS
  ) {
    state.lastMomentAt = now;
    state.lastCuteAt = now;
    return {
      kind: "cute",
      intensity: clamp(
        brightSparkle
          ? 0.35 + highs / 90
          : 0.3 + spectrumPeak / 120
      ),
      reason: brightSparkle ? "bright-sparkle" : "sparse-melody",
      tempoBpm: state.tempoBpm,
      bassLevel: primaryBass,
    };
  }

  const occasionalDance =
    beatOnset &&
    state.tempoBpm >= 75 &&
    state.tempoBpm <= 175 &&
    state.beatHits.length >= 4 &&
    energy >= 14 &&
    primaryBass < MIN_BASS_AMPLITUDE &&
    now - state.lastDanceAt >= DANCE_INTERVAL_MS;
  if (occasionalDance) {
    state.lastMomentAt = now;
    state.lastDanceAt = now;
    return {
      kind: "dance",
      intensity: clamp(energy / 80),
      reason: "groove",
      tempoBpm: state.tempoBpm,
      bassLevel: primaryBass,
    };
  }

  return null;
}
