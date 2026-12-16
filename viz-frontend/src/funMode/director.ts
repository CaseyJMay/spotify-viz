// Fun Mode's director: decides when a moment (an animation) should appear.
//
// Fun Mode is a surprise, not a running commentary. It stays quiet through
// verses, grooves and choruses and fires only when the music breaks open
// after a build-up: the drop after a breakdown, or the moment a swelling song
// bursts into its peak (the engine's "climax"). That makes it rare: usually
// once or twice a song, never closer than the engine's climax gap.
//
// A drop doesn't end at its first beat, though. After one, a fresh animation
// takes over on every bar's downbeat, in 4-bar phrases: at each phrase's end
// the run goes on only while the drop's energy holds, so runs come out 4, 8,
// 12 or 16 bars long (as marked in whole-song Fun Mode training).
import type { MusicState, SectionKind } from "../audio/engine";
import type { FunAssetKind } from "./assets";

export interface FunMoment {
  kind: FunAssetKind;
  intensity: number;
  /** When it should land (performance.now() time). Climaxes land right away. */
  at: number;
  /** How long it stays, in whole bars when the beat is known. */
  holdMs: number;
  /** One beat in ms (0 when unknown), so the view can move in time. */
  beatMs: number;
  /** "sustain": a follow-up every bar while a drop keeps going. */
  reason: "drop" | "release" | "sustain";
  tempoBpm: number;
  bassLevel: number;
}

export interface FunDirectorTelemetry {
  tempoBpm: number;
  beatConfidence: number;
  locked: boolean;
  section: SectionKind;
  tension: number;
  energy: number;
  bass: number;
  kickRate: number;
  hatRate: number;
  onset: number;
  beat: boolean;
  downbeat: boolean;
}

export interface FunDirectorState {
  startedAt: number;
  /** The engine's song epoch this state belongs to. */
  songEpoch: number;
  lastMomentAt: number;
  /** A drop being sustained: when its last animation landed and how many so far. */
  run: {
    lastAt: number;
    count: number;
    climaxAt: number;
    /** Mean intensity of each bar so far, and the running sum for this one. */
    bars: number[];
    sum: number;
    frames: number;
  } | null;
  tempoBpm: number;
  telemetry: FunDirectorTelemetry;
}

/** Nothing in the first moments after Fun Mode is turned on. */
const WARMUP_MS = 3500;
/**
 * A sustained drop: a fresh animation every bar, in 4-bar phrases, up to 16.
 * In whole-song training, dance drops got one GIF per bar in runs of exactly
 * 8 or 16, ending where the energy fell at a phrase's end.
 */
export const SUSTAIN_BARS = 1;
export const SUSTAIN_MAX = 16;
/** Tunable by the training replay; the app never changes it. */
export const DIRECTOR_TUNING = {
  sustainBars: SUSTAIN_BARS,
  sustainMax: SUSTAIN_MAX,
  /** A run ends when the bass has been gone this many bars. */
  sustainEndBars: 1.5,
  /** Runs are judged at phrase ends: every this-many animations. */
  phraseBars: 4,
  /** ...and go on only if the last 2 bars averaged at least this intensity (0-1). */
  phraseKeep: 0.6,
};
/** Plan each follow-up this long before its downbeat, so it can land on it. */
const SUSTAIN_LEAD_MS = 600;

/** One bar in ms. Half-time readings (under 90 BPM) are doubled: a drop's bar is short. */
function barLength(music: MusicState): number {
  const { beat } = music;
  if (!beat.locked || beat.bpm <= 0) return 2000;
  const bpm = beat.bpm < 90 ? beat.bpm * 2 : beat.bpm;
  return (4 * 60000) / bpm;
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function createFunDirectorState(now: number): FunDirectorState {
  return {
    startedAt: now,
    songEpoch: -1,
    lastMomentAt: -Infinity,
    run: null,
    tempoBpm: 0,
    telemetry: {
      tempoBpm: 0,
      beatConfidence: 0,
      locked: false,
      section: "silent",
      tension: 0,
      energy: 0,
      bass: 0,
      kickRate: 0,
      hatRate: 0,
      onset: 0,
      beat: false,
      downbeat: false,
    },
  };
}

/** Call once per analysed frame. Returns a moment to play, or null. */
export function updateFunDirector(
  state: FunDirectorState,
  music: MusicState,
  now: number
): FunMoment | null {
  const { beat, section, kick, hat } = music;
  state.tempoBpm = beat.locked ? Math.round(beat.bpm) : 0;
  state.telemetry = {
    tempoBpm: state.tempoBpm,
    beatConfidence: beat.confidence,
    locked: beat.locked,
    section: section.kind,
    tension: section.tension,
    energy: music.energy,
    bass: music.bass,
    kickRate: kick.rate,
    hatRate: hat.rate,
    onset: music.onset,
    beat: beat.isBeat,
    downbeat: beat.isDownbeat,
  };

  // A new song, a restart or a seek: nothing carries over from before.
  if (state.songEpoch !== music.songEpoch) {
    state.songEpoch = music.songEpoch;
    state.run = null;
    state.lastMomentAt = -Infinity;
  }
  // A run ends with silence, or when the engine forgets its climax.
  if (music.silent || (state.run && section.lastClimaxAt !== state.run.climaxAt)) state.run = null;

  // Sustaining a drop: the next animation every bar, while the bass holds;
  // at each phrase's end, only while the energy holds too.
  if (state.run && !section.climax) {
    const bar = barLength(music);
    const run = state.run;
    run.sum += section.intensity;
    run.frames += 1;
    if (section.bassGapMs > DIRECTOR_TUNING.sustainEndBars * bar || run.count >= DIRECTOR_TUNING.sustainMax) {
      state.run = null;
    } else if (now >= run.lastAt + DIRECTOR_TUNING.sustainBars * bar - SUSTAIN_LEAD_MS) {
      const bars = [...run.bars, run.frames > 0 ? run.sum / run.frames : 0];
      if (run.count % DIRECTOR_TUNING.phraseBars === 0) {
        const recent = bars.slice(-2);
        const held = recent.reduce((a, b) => a + b, 0) / recent.length;
        if (held < DIRECTOR_TUNING.phraseKeep) {
          state.run = null;
          return null;
        }
      }
      const at = retargetToDownbeat(music, run.lastAt + DIRECTOR_TUNING.sustainBars * bar, now);
      state.run = { ...run, lastAt: at, count: run.count + 1, bars, sum: 0, frames: 0 };
      state.lastMomentAt = at;
      return {
        kind: "bass",
        reason: "sustain",
        intensity: 0.8,
        at,
        // Stay until the next one takes over.
        holdMs: DIRECTOR_TUNING.sustainBars * bar,
        beatMs: bar / 4,
        tempoBpm: state.tempoBpm,
        bassLevel: Math.round(music.bass * 100),
      };
    }
    return null;
  }

  if (!section.climax || music.silent) return null;
  if (now - state.startedAt < WARMUP_MS) return null;

  // A drop is the bass (or the kick) coming back in force; a release is the
  // song itself breaking open (a big chorus, a key change, the band coming in).
  const drop =
    section.climaxKind === "bass" ||
    section.climaxKind === "drop" ||
    section.kind === "drop" ||
    section.kind === "breakdown" ||
    section.kind === "build";
  const bar = barLength(music);
  const beatMs = beat.locked && beat.bpm > 0 ? bar / 4 : 0;
  // A drop is sustained: this one stays until the next takes over, a bar on.
  // A release stays for about two bars (3-5 s).
  const holdMs = drop ? DIRECTOR_TUNING.sustainBars * bar : beatMs > 0 ? clamp(8 * beatMs, 3000, 5200) : 4000;
  const at = now;
  state.lastMomentAt = now;
  state.run = drop ? { lastAt: at, count: 1, climaxAt: section.lastClimaxAt, bars: [], sum: 0, frames: 0 } : null;
  return {
    // The drop itself gets a big reaction; the follow-ups move to the bass.
    kind: "high-energy",
    reason: drop ? "drop" : "release",
    intensity: clamp(section.climaxStrength),
    at,
    holdMs,
    beatMs,
    tempoBpm: state.tempoBpm,
    bassLevel: Math.round(music.bass * 100),
  };
}

/**
 * Re-aim a planned moment at the downbeat nearest its target, as the engine
 * currently sees the bar. (Climaxes land immediately, so this only matters
 * for moments planned ahead, e.g. from the Lab.)
 */
export function retargetToDownbeat(music: MusicState, at: number, now: number): number {
  const { beat } = music;
  if (!beat.locked || beat.bpm <= 0 || !Number.isFinite(beat.nextAt)) return at;
  const period = 60000 / beat.bpm;
  const nextInBar = (Math.round(beat.barPhase * 4 - beat.phase) + 1) % 4;
  const upcoming = beat.nextAt + ((4 - nextInBar) % 4) * period;
  const bars = Math.round((at - upcoming) / (4 * period));
  const target = upcoming + bars * 4 * period;
  return Math.abs(target - at) <= period * 2.5 && target > now ? target : at;
}
