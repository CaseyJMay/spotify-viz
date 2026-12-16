import { Song } from "../types";
import type { MusicState, SectionKind } from "../audio/engine";

const BAND_COUNT = 25;

export interface MusicalScene {
  energy: {
    bass: number;
    mids: number;
    highs: number;
  };
  motionRate: number;
  direction: number;
  phase: number;
  accentIndex: number;
  accentStrength: number;
  flowAngle: number;
  depth: number;
  texture: number;
  novelty: number;
}

interface SceneValues {
  accentStrength: number;
  flowAngle: number;
  depth: number;
  texture: number;
}

interface AnalyzerState {
  songKey: string;
  seed: number;
  lastTime: number;
  shortSpectrum: number[];
  mediumSpectrum: number[];
  longSpectrum: number[];
  shortEnergy: number;
  mediumEnergy: number;
  longEnergy: number;
  energy: MusicalScene["energy"];
  novelty: number;
  sustainedShift: number;
  cooldownUntil: number;
  revision: number;
  motionPhase: number;
  motionVelocity: number;
  targetMotionVelocity: number;
  lastSection: SectionKind;
  current: SceneValues;
  target: SceneValues;
}

let analyzerState: AnalyzerState | null = null;

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededUnit(seed: number, offset: number): number {
  let value = seed + Math.imul(offset + 1, 0x9e3779b1);
  value ^= value >>> 16;
  value = Math.imul(value, 0x21f0aaad);
  value ^= value >>> 15;
  value = Math.imul(value, 0x735a2d97);
  value ^= value >>> 15;
  return (value >>> 0) / 4294967295;
}

function smoothingAlpha(deltaSeconds: number, timeConstant: number): number {
  return 1 - Math.exp(-deltaSeconds / timeConstant);
}

function smoothValue(current: number, target: number, deltaSeconds: number, timeConstant: number): number {
  return current + (target - current) * smoothingAlpha(deltaSeconds, timeConstant);
}

/** The spectrum's shape (sums to 1), so the scene follows timbre, not volume. */
function normalizeSpectrum(music: MusicState): { spectrum: number[]; energy: number } {
  const spectrum = music.spectrum.slice(0, BAND_COUNT);
  const total = spectrum.reduce((sum, value) => sum + value, 0);
  if (total <= 0.001) return { spectrum: spectrum.map(() => 0), energy: 0 };
  return { spectrum: spectrum.map((value) => value / total), energy: music.energy };
}

function spectralDistance(first: number[], second: number[]): number {
  let distance = 0;
  for (let index = 0; index < BAND_COUNT; index += 1) {
    distance += Math.abs(first[index] - second[index]);
  }
  return distance * 0.5;
}

function interpolateSpectrum(current: number[], target: number[], alpha: number): void {
  for (let index = 0; index < BAND_COUNT; index += 1) {
    current[index] += (target[index] - current[index]) * alpha;
  }
}

function songIdentity(song: Song): string {
  return `${song.title}|${song.artists}|${song.album_cover}`;
}

function createState(
  songKey: string,
  spectrum: number[],
  energy: number,
  now: number,
  previous: AnalyzerState | null
): AnalyzerState {
  const seed = hashString(songKey);
  const baseFlow = (seededUnit(seed, 1) - 0.5) * 0.5;
  const initial = {
    accentStrength: 0.12 + seededUnit(seed, 2) * 0.08,
    flowAngle: baseFlow,
    depth: 0.9 + seededUnit(seed, 3) * 0.2,
    texture: 0.88 + seededUnit(seed, 4) * 0.24,
  };
  const targetMotionVelocity =
    (0.88 + seededUnit(seed, 5) * 0.2) * (seededUnit(seed, 6) > 0.5 ? 1 : -1);

  return {
    songKey,
    seed,
    lastTime: now,
    shortSpectrum: [...spectrum],
    mediumSpectrum: [...spectrum],
    longSpectrum: [...spectrum],
    shortEnergy: energy,
    mediumEnergy: energy,
    longEnergy: energy,
    energy: { bass: 0, mids: 0, highs: 0 },
    novelty: 0,
    sustainedShift: 0,
    cooldownUntil: now + 6000,
    revision: 0,
    motionPhase: previous?.motionPhase ?? seededUnit(seed, 7) * Math.PI * 2,
    motionVelocity: previous?.motionVelocity ?? targetMotionVelocity,
    targetMotionVelocity,
    lastSection: previous?.lastSection ?? "silent",
    current: previous ? { ...previous.current } : { ...initial },
    target: { ...initial },
  };
}

function updateSceneTarget(state: AnalyzerState, novelty: number): void {
  state.revision += 1;
  const offset = state.revision * 5;
  state.target = {
    accentStrength: 0.28 + seededUnit(state.seed, offset) * 0.32 + novelty * 0.18,
    flowAngle: (seededUnit(state.seed, offset + 1) - 0.5) * 1.35,
    depth: 0.82 + seededUnit(state.seed, offset + 2) * 0.42,
    texture: 0.78 + seededUnit(state.seed, offset + 3) * 0.5,
  };
}

export function getMusicalScene(song: Song, music: MusicState): MusicalScene {
  const now = performance.now();
  const { spectrum, energy: rawEnergy } = normalizeSpectrum(music);
  const songKey = songIdentity(song);
  if (!analyzerState || analyzerState.songKey !== songKey) {
    analyzerState = createState(songKey, spectrum, rawEnergy, now, analyzerState);
  }

  const state = analyzerState;
  const deltaSeconds = clamp((now - state.lastTime) / 1000, 0, 0.1);
  state.lastTime = now;

  interpolateSpectrum(state.shortSpectrum, spectrum, smoothingAlpha(deltaSeconds, 0.8));
  interpolateSpectrum(state.mediumSpectrum, spectrum, smoothingAlpha(deltaSeconds, 4.5));
  interpolateSpectrum(state.longSpectrum, spectrum, smoothingAlpha(deltaSeconds, 18));
  state.shortEnergy = smoothValue(state.shortEnergy, rawEnergy, deltaSeconds, 0.8);
  state.mediumEnergy = smoothValue(state.mediumEnergy, rawEnergy, deltaSeconds, 4.5);
  state.longEnergy = smoothValue(state.longEnergy, rawEnergy, deltaSeconds, 18);

  const shortChange = spectralDistance(state.shortSpectrum, state.mediumSpectrum);
  const structuralChange = spectralDistance(state.mediumSpectrum, state.longSpectrum);
  const energyChange = Math.abs(state.mediumEnergy - state.longEnergy);
  const noveltyTarget = clamp((structuralChange * 1.9 + shortChange * 0.75 + energyChange * 0.55 - 0.055) / 0.28);
  state.novelty = smoothValue(state.novelty, noveltyTarget, deltaSeconds, 1.4);

  if (state.novelty > 0.28) {
    state.sustainedShift += deltaSeconds;
  } else {
    state.sustainedShift = Math.max(0, state.sustainedShift - deltaSeconds * 1.8);
  }

  // A new section of the song (the drop, a breakdown) re-frames the scene.
  const section = music.section.kind;
  const sectionTurned =
    section !== state.lastSection &&
    (section === "drop" || section === "breakdown" || section === "build");
  state.lastSection = section;
  if (sectionTurned && now >= state.cooldownUntil - 8000) {
    updateSceneTarget(state, Math.max(state.novelty, section === "drop" ? 0.8 : 0.5));
    state.sustainedShift = 0;
    state.cooldownUntil = now + 12000;
  } else if (state.sustainedShift >= 1.25 && now >= state.cooldownUntil) {
    updateSceneTarget(state, state.novelty);
    state.sustainedShift = 0;
    state.cooldownUntil = now + 12000;
  }

  const sceneAlpha = smoothingAlpha(deltaSeconds, 8);
  state.current.accentStrength += (state.target.accentStrength - state.current.accentStrength) * sceneAlpha;
  state.current.flowAngle += (state.target.flowAngle - state.current.flowAngle) * sceneAlpha;
  state.current.depth += (state.target.depth - state.current.depth) * sceneAlpha;
  state.current.texture += (state.target.texture - state.current.texture) * sceneAlpha;
  state.motionVelocity = smoothValue(
    state.motionVelocity,
    state.targetMotionVelocity,
    deltaSeconds,
    6
  );
  state.motionPhase += state.motionVelocity * deltaSeconds;

  // The bass follows the engine's breath (already shaped to swell and settle),
  // so the atmosphere breathes with each bass note instead of drifting.
  const directTargets = { bass: Math.max(music.breath, music.bass * 0.6), mids: music.mids, highs: music.highs };
  for (const key of ["bass", "mids", "highs"] as const) {
    const rising = directTargets[key] > state.energy[key];
    const timeConstant = key === "bass" ? (rising ? 0.05 : 0.32) : rising ? 0.28 : 0.75;
    state.energy[key] = smoothValue(state.energy[key], directTargets[key], deltaSeconds, timeConstant);
  }

  return {
    energy: state.energy,
    motionRate: Math.abs(state.motionVelocity),
    direction: state.motionVelocity >= 0 ? 1 : -1,
    phase: state.motionPhase,
    accentIndex: 2,
    accentStrength: state.current.accentStrength,
    flowAngle: state.current.flowAngle,
    depth: state.current.depth,
    texture: state.current.texture,
    novelty: state.novelty,
  };
}
