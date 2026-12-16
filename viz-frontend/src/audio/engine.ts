// VizJam's music engine: the one place that listens to the audio and decides
// what is happening in the music. Visualizers, backgrounds, effects and Fun
// Mode all read the MusicState it produces instead of doing their own
// detection.
//
// Input: the 25 logarithmic frequency bands (linear magnitudes, any scale),
// once per animation frame. Everything is measured relative to the song's own
// recent loudness, so system volume and mastering level don't matter.
//
// Pure TypeScript with no DOM access, so it runs in the browser, the desktop
// app and the offline tests (scripts/engine-test.cjs) identically.

export const BAND_COUNT = 25;

export interface Hit {
  /** A hit was detected on this frame. */
  active: boolean;
  /** Strength of the latest hit, 0..1. */
  strength: number;
  lastAt: number;
  /** 1 at a hit, decaying to 0 within a fraction of a second. */
  envelope: number;
  /** Hits per second over the last few seconds. */
  rate: number;
}

export interface BeatState {
  /** 0 until a tempo has been found. */
  bpm: number;
  /** 0..1: how sure the engine is about the tempo and where the beat falls. */
  confidence: number;
  locked: boolean;
  /** A beat falls on this frame (predicted, so it lands on time). */
  isBeat: boolean;
  isDownbeat: boolean;
  count: number;
  /** 0 at a beat, rising to 1 just before the next. */
  phase: number;
  /** 0..1 through the current 4-beat bar. */
  barPhase: number;
  lastAt: number;
  nextAt: number;
  /** 1 on the beat, easing to 0 across it; 0 while unlocked. */
  pulse: number;
}

/**
 * The bass pulse: one evenly shaped swell per low-end hit, for anything that
 * should "hit" with the music. Every hit has the same rise and fall; only its
 * height varies a little with how hard it landed, so the hills look consistent.
 */
export interface PulseState {
  /** The current height of the swell, 0..1. */
  value: number;
  /** A new hit started on this frame. */
  fired: boolean;
  /** Height of the latest hit, 0.6..1. */
  level: number;
  lastAt: number;
  /** True when the latest hit was the first beat of a bar. */
  downbeat: boolean;
  count: number;
}

/** Rise time and fall time of every bass pulse, in ms. */
export const PULSE_ATTACK_MS = 45;
export const PULSE_DECAY_MS = 260;

/** Height of a pulse `elapsed` ms after it started (before scaling by level). */
export function pulseShape(elapsed: number): number {
  if (elapsed < 0) return 0;
  if (elapsed < PULSE_ATTACK_MS) {
    const t = elapsed / PULSE_ATTACK_MS;
    return 1 - (1 - t) * (1 - t);
  }
  return Math.exp(-(elapsed - PULSE_ATTACK_MS) / PULSE_DECAY_MS);
}

export type SectionKind = "silent" | "calm" | "steady" | "build" | "drop" | "breakdown";

export interface SectionState {
  kind: SectionKind;
  since: number;
  /** Current loudness relative to the loudest part heard recently, 0..1. */
  intensity: number;
  /** Positive while energy is rising, negative while falling. */
  trend: number;
  /**
   * True on the frame the music breaks open after a build-up: a sudden jump to
   * the song's peak loudness after a quieter or rising stretch, or a drop.
   * Rare by design: at most once every ENGINE_TUNING.climaxGapMs.
   */
  climax: boolean;
  /** 0..1: how big the last climax was. */
  climaxStrength: number;
  lastClimaxAt: number;
  /** 0..1: how much tension has built up (a climax needs some). */
  tension: number;
  /**
   * What the last climax was: "bass" (the sub-bass came back in full after a
   * gap: the classic drop) or "release" (the song's loudness broke open after
   * a long build, e.g. a big final chorus). ("drop", the kick returning after
   * a breakdown, no longer fires one: in training it was a false alarm.)
   */
  climaxKind: ClimaxKind | null;
  /** Is the sub-bass playing right now (near the song's usual bass level)? */
  bassPresent: boolean;
  /** How long the sub-bass has been away, in ms (0 while it plays). */
  bassGapMs: number;
  /**
   * How steady a groove this song has had so far, 0..1: the beat tracker's
   * confidence, averaged over the song (most weight on the last ~30 s).
   * Dance, rap and pop sit near 0.9; lofi, acoustic and mellow songs well
   * under 0.7.
   */
  groove: number;
  /** Whether big moments (climaxes) can fire in this song: its groove is steady enough. */
  armed: boolean;
}

/**
 * Climax tuning, fitted to Fun Mode training. Exported so the training replay
 * (scripts/training-replay.cjs) can try alternatives; the app never changes it.
 */
export const ENGINE_TUNING = {
  /**
   * How far the bass must jump at a drop: from its typical (median) level in
   * the 2.4 s before to its peak as it lands. In training, every drop people
   * wanted jumped 51-85 dB; bass lines that dipped and came back, 22-46.
   */
  bassDropDb: 48,
  /** The bass counts as back "in full" within this many dB of the song's full level. */
  bassFullDb: 8,
  /** ...and as present at all within this many. */
  bassPresentDb: 15,
  /** A drop needs at least this long without the bass in full first. */
  bassGapMs: 1200,
  /** An early drop (before the song settles) must beat all earlier bass by this much. */
  earlyDropDb: 12,
  /** ...and can't come in the song's first this-many ms. */
  earlyMinMs: 4000,
  /**
   * A song settles (its loudness trends mean something) after this long.
   * Before then only a big early drop counts. In training (40 songs), bass
   * returns 12-20 s in were mostly an intro's or verse's beat starting: going
   * from 12 to 20 s cut false starts by a third and missed few real drops.
   */
  settleMs: 20000,
  /** Climaxes are at least this far apart. */
  climaxGapMs: 40000,
  /** Whether a release (a loudness break after a build, no bass drop) counts. */
  releases: true,
  /** A release needs this much tension (0-1, full after ~8 s held back). */
  releaseTension: 0.75,
  /**
   * ...and a jump this big (with a beat; +1 without). On the analyser's
   * compressed scale a steady song reaches ~1.8, a slow crescendo ~2.4, a
   * real break 4+. Training (mostly rap and EDM) favoured 5, but 4 keeps a
   * swelling ballad's break ("You Raise Me Up"); 3 let in false alarms.
   */
  releaseJump: 4,
  // A bigger drop overrides the cooldown. In training, a fake-out (the bass
  // back briefly before the real drop) often fired 3-18 s early, and the
  // cooldown then blocked the real drop. A bass return after a real gap that
  // lands clearly bigger (biggerDropDb above the last climax, or at the song's
  // loudest bass so far) fires again.
  biggerDrop: true,
  biggerDropGapMs: 3000,
  biggerDropDb: 6,
  biggerDropMinMs: 4000,
  /**
   * The song-type gate, the way DJ software only allows build/drop labels on
   * "high energy" tracks. Climaxes fire only while the song's groove (its
   * average beat confidence) is at least this. In whole-song training, every
   * misfire in a mellow song (lofi, acoustic, indie) came with a groove of
   * 0.21-0.68, and dance and rap drops with 0.7-0.9. With gateMode 1, 0.7
   * scored best (precision 21% -> 43%, misfires 30 -> 9 an hour, no wanted
   * moments lost). 0 turns the gate off.
   */
  gateGroove: 0.7,
  /** How quickly the groove average follows the song (time constant, ms). */
  gateTauMs: 30000,
  /**
   * 0: the gate follows the running average. 1: it holds the song's best
   * groove so far, so a long breakdown can't disarm the drop that ends it.
   * 2: the average only moves while the bass is playing (same idea).
   */
  gateMode: 1,

};

export type ClimaxKind = "bass" | "drop" | "release";

/** Climaxes are at least this far apart. */
export const CLIMAX_GAP_MS = ENGINE_TUNING.climaxGapMs;

export interface MusicState {
  time: number;
  silent: boolean;
  /**
   * Counts track changes, restarts and seeks. Whatever keeps per-song state
   * (Fun Mode's runs and cooldowns) starts over when it changes.
   */
  songEpoch: number;
  /** 25 bands, 0..1, each relative to its own recent peak, smoothed for display. */
  spectrum: number[];
  /** The same 25 bands with a much quicker response: snaps up on a hit and
   *  falls within about a tenth of a second. For equalizer-style visuals. */
  spectrumFast: number[];
  /** Legacy-scale smoothed bands (roughly 0..120) for older visualizers. */
  bands: Record<string, number>;
  /** This frame's input bands, unprocessed (for recording and replay). */
  input: number[];
  bass: number;
  mids: number;
  highs: number;
  /** Overall smoothed energy, 0..1. */
  energy: number;
  /** How much new sound is starting right now, 0..1. */
  onset: number;
  kick: Hit;
  snare: Hit;
  hat: Hit;
  beat: BeatState;
  /** Even, consistent swells on the bass hits. Prefer this to kick for visuals. */
  pulse: PulseState;
  /** When to send a light ring out from the artwork: on the beat grid when the
   *  tempo is locked (every beat with bass under it; only the bar's first beat
   *  in calm passages), on bass hits otherwise. Even, unlike raw kicks, which
   *  in rap and trap rarely sit on every beat. */
  ring: { fired: boolean; level: number; downbeat: boolean };
  /** Bass level smoothed slowly (~0.4 s), for breathing rather than hitting. */
  low: number;
  /** How hard the bass is pushing right now, 0..1: swells within a few
   *  hundredths of a second on every bass note and falls back over about a
   *  quarter of a second. Measured against the song's recent bass peaks, so it
   *  uses its whole range in quiet and loud songs alike. For auras and glows. */
  breath: number;
  section: SectionState;
}

// ---------------------------------------------------------------- tuning

// A kick is a sub-bass thump with a punchier attack just above it. Requiring
// both keeps bass notes and the wobble of a kick's tail against the bassline
// from reading as new kicks.
const KICK_SUB_BANDS = [0, 1, 2]; // 20-90 Hz
// Starts above 120 Hz: a loud sub-bass note's analysis window smears up to
// ~120 Hz, and that smear mustn't count as a kick's punch.
const KICK_PUNCH_BANDS = [4, 5]; // 120-200 Hz
// A snare is a body thump plus a noisy crack; needing both keeps chord changes
// (tonal, low-mid only) from reading as snares.
const SNARE_BODY_BANDS = [6, 7, 8, 9]; // 200-500 Hz
const SNARE_CRACK_BANDS = [15, 16, 17, 18]; // 1.6-4 kHz
const HAT_BANDS = [20, 21, 22, 23, 24]; // 5-20 kHz

/** Near-digital silence in the bands' own units (computeBands at -88 dB). */
const SILENCE_LEVEL = 0.05;
const FLUX_LAG_MS = 24;
const THRESHOLD_WINDOW_MS = 1500;

const ODF_HOP_MS = 10;
const TEMPO_WINDOW_MS = 8000;
const TEMPO_EVERY_MS = 250;
const MIN_BPM = 62;
const MAX_BPM = 190;
/** Faster than this, prefer reading the tempo at half speed. */
const MAX_PREFERRED_BPM = 165;
/**
 * Beats are predicted this far ahead of where the onsets were measured, to
 * cancel the analysis window and capture delay so visuals land with the sound.
 */
const BEAT_LEAD_MS = 40;

function clamp(value: number, min = 0, max = 1): number {
  return value < min ? min : value > max ? max : value;
}

/** Exponential smoothing factor for a time constant, frame-rate independent. */
function follow(dt: number, tau: number): number {
  return 1 - Math.exp(-dt / tau);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function emptyHit(): Hit {
  return { active: false, strength: 0, lastAt: -Infinity, envelope: 0, rate: 0 };
}

// ------------------------------------------------------ onset detector

/** Spectral-flux peak picker with a threshold that adapts to the song. */
class OnsetDetector {
  private history: { t: number; v: number }[] = [];
  private armed = true;
  private hits: number[] = [];
  private peak = 0;
  readonly state: Hit = emptyHit();

  constructor(
    private readonly refractoryMs: number,
    private readonly sensitivity: number,
    private readonly floor: number,
    private readonly decayMs: number,
    /** A hit must reach this fraction of the recent strongest hits. */
    private readonly peakGate: number
  ) {}

  update(flux: number, now: number, dt: number): void {
    const cutoff = now - THRESHOLD_WINDOW_MS;
    while (this.history.length && this.history[0].t < cutoff) this.history.shift();
    const values = this.history.map((h) => h.v);
    const med = median(values);
    const mad = median(values.map((v) => Math.abs(v - med))) * 1.4826;
    this.peak = Math.max(flux, this.peak * Math.exp(-dt / 3000));
    const threshold = Math.max(this.floor, med + this.sensitivity * mad + this.floor * 0.5, this.peak * this.peakGate);
    this.history.push({ t: now, v: flux });

    const s = this.state;
    s.active = false;
    s.envelope *= Math.exp(-dt / this.decayMs);
    if (!this.armed && (flux < threshold * 0.6 || now - s.lastAt > this.refractoryMs * 3)) {
      this.armed = true;
    }
    if (this.armed && flux > threshold && now - s.lastAt >= this.refractoryMs && values.length > 8) {
      s.active = true;
      s.strength = clamp((flux - threshold) / (threshold + 1e-6) * 0.5 + 0.35);
      s.lastAt = now;
      s.envelope = Math.max(s.envelope, s.strength);
      this.armed = false;
      this.hits.push(now);
    }
    while (this.hits.length && this.hits[0] < now - 4000) this.hits.shift();
    s.rate = this.hits.length / 4;
  }

  reset(): void {
    this.history = [];
    this.hits = [];
    this.armed = true;
    this.peak = 0;
    Object.assign(this.state, emptyHit());
  }
}

// ---------------------------------------------------------- the engine

export class MusicEngine {
  private lastTime = -1;
  private reference = 0; // recent loud level (mean band magnitude)
  private silentSince = 0;
  private compressedHistory: { t: number; c: Float64Array }[] = [];
  private peaks = new Float64Array(BAND_COUNT);
  private display = new Float64Array(BAND_COUNT);
  private displayFast = new Float64Array(BAND_COUNT);
  private breathPeak = 0.05;
  private breathFloor = 0;
  private legacy = new Float64Array(BAND_COUNT);
  private kick = new OnsetDetector(120, 2.2, 0.035, 160, 0.45);
  private snare = new OnsetDetector(110, 2.4, 0.03, 140, 0.35);
  private hat = new OnsetDetector(60, 2.4, 0.03, 80, 0.3);
  private onsetPeak = 0.05;

  // Tempo: onset-strength signal on a fixed 10 ms grid.
  private odf: number[] = [];
  private odfTime = -1;
  private odfLast = 0;
  private lastTempoAt = -Infinity;
  private candidateBpm = 0;
  private candidateVotes = 0;

  // Beat clock.
  private period = 0; // ms
  private beatConfidence = 0;
  private slotScore = [0, 0, 0, 0];
  private downbeatSlot = 0;
  // Evidence gathered across the current beat, to find the bar's first beat.
  private beatProfile = new Float64Array(BAND_COUNT);
  private beatFrames = 0;
  /** Average spectrum of the beat two back and one back. */
  private profileHistory: Array<Float64Array | null> = [null, null];
  private beatKick = 0;
  private beatSnare = 0;
  private changeAverage = 0;

  // Sections.
  private short = 0;
  private medium = 0;
  private long = 0;
  private loudest = 0;
  private buildFor = 0;
  // Climax envelopes, in dB, built on a held peak level so single drum hits
  // don't read as jumps: fast (~80 ms) and slow (~3 s) follow it, and the
  // loudest slow level marks the song's current peak.
  private peakHold = 0;
  private climaxFast = 0;

  private climaxSlow = 0;
  private climaxLoudest = 0;
  /** Recent fast-envelope readings, to tell a sudden jump from a slow rise. */
  private climaxRecent: Array<{ at: number; level: number }> = [];
  /** How long the music has been held back (quieter than its peak, or rising). */
  private tensionFor = 0;
  // Sub-bass tracking for drops (dB of the 20-90 Hz bands).
  private bassFast = -120;
  private bassHold = -120;
  private bassRef = -120;
  private bassPresentAt = -1;
  /** The loudest the bass got during the current (or last) gap, and how long that gap was. */
  private bassFullAt = -1;
  /** The loudest bass so far this song, and as it was when the bass last came back. */
  private bassSongMax = -120;
  private bassReturnPrevMax = -120;
  /** Raw bass level, sampled every 30 ms over the last 2.6 s. */
  private bassSamples: Array<{ at: number; db: number }> = [];
  private bassReturnUntil = 0;
  private bassReturnFloor = -120;
  /** The song's groove average (see SectionState.groove), as a weighted sum. */
  private grooveSum = 0;
  private grooveWeight = 0;
  private grooveBest = 0;
  /** How long the bass had been away when the current return started. */
  private bassReturnGap = 0;
  /** The bass level when the last climax fired. */
  private climaxBass = -120;
  private lastKickRichAt = -Infinity;
  private soundSince = -1;
  private songKickRate = 0;

  readonly state: MusicState = {
    time: 0,
    silent: true,
    songEpoch: 0,
    spectrum: new Array(BAND_COUNT).fill(0),
    spectrumFast: new Array(BAND_COUNT).fill(0),
    bands: {},
    input: [],
    bass: 0,
    mids: 0,
    highs: 0,
    energy: 0,
    onset: 0,
    kick: this.kick.state,
    snare: this.snare.state,
    hat: this.hat.state,
    beat: {
      bpm: 0,
      confidence: 0,
      locked: false,
      isBeat: false,
      isDownbeat: false,
      count: 0,
      phase: 0,
      barPhase: 0,
      lastAt: -Infinity,
      nextAt: Infinity,
      pulse: 0,
    },
    pulse: { value: 0, fired: false, level: 0, lastAt: -Infinity, downbeat: false, count: 0 },
    ring: { fired: false, level: 0, downbeat: false },
    low: 0,
    breath: 0,
    section: { kind: "silent", since: 0, intensity: 0, trend: 0, climax: false, climaxStrength: 0, lastClimaxAt: -Infinity, tension: 0, climaxKind: null, bassPresent: false, bassGapMs: 0, groove: 0, armed: false },
  };
  private recentKickStrengths: number[] = [];
  /** Share of recent beats that carried a kick (so missed ones can be filled in). */
  private kickOnBeatShare = 0;
  private beatAwaitingPulse = -Infinity;

  /** Feed one frame of band magnitudes (25 linear values) taken at `now` ms. */
  update(raw: ArrayLike<number>, now: number): MusicState {
    const dt = this.lastTime < 0 ? 16.7 : clamp(now - this.lastTime, 1, 100);
    this.lastTime = now;
    const s = this.state;
    s.time = now;
    for (let b = 0; b < BAND_COUNT; b++) s.input[b] = raw[b] || 0;

    // ---- level and silence
    let total = 0;
    for (let b = 0; b < BAND_COUNT; b++) total += Math.max(0, raw[b] || 0);
    total /= BAND_COUNT;
    if (total > SILENCE_LEVEL) this.silentSince = now;
    const silent = now - this.silentSince > 300;
    s.silent = silent;
    // A pause of more than a few seconds: whatever plays next starts fresh.
    if (silent && now - this.silentSince > 3000 && (s.beat.bpm !== 0 || this.odf.length > 0)) this.newSong();
    if (total > this.reference) this.reference += (total - this.reference) * follow(dt, 60);
    else this.reference *= Math.exp(-dt / 9000);
    const ref = Math.max(this.reference, SILENCE_LEVEL);

    // ---- compressed spectrum (gain-invariant) and spectral flux
    const c = new Float64Array(BAND_COUNT);
    const norm = Math.log1p(50);
    for (let b = 0; b < BAND_COUNT; b++) c[b] = Math.log1p(Math.max(0, raw[b] || 0) / (ref * 0.02)) / norm;
    let past: Float64Array | null = null;
    for (let i = this.compressedHistory.length - 1; i >= 0; i--) {
      if (now - this.compressedHistory[i].t >= FLUX_LAG_MS) {
        past = this.compressedHistory[i].c;
        break;
      }
    }
    this.compressedHistory.push({ t: now, c });
    while (this.compressedHistory.length > 12) this.compressedHistory.shift();

    const flux = (bands: number[]) => {
      if (!past || silent) return 0;
      let sum = 0;
      for (const b of bands) sum += Math.max(0, c[b] - past[b]);
      return sum / bands.length;
    };
    const kickFlux = Math.sqrt(flux(KICK_SUB_BANDS) * flux(KICK_PUNCH_BANDS));
    // A kick's click also has some crack; a snare has crack without the sub-bass.
    const crackFlux = flux(SNARE_CRACK_BANDS);
    const subFlux = flux(KICK_SUB_BANDS);
    const crackShare = crackFlux > 0 ? clamp((crackFlux - 0.5 * subFlux) / crackFlux) : 0;
    const snareFlux = Math.sqrt(flux(SNARE_BODY_BANDS) * crackFlux) * crackShare;
    const hatFlux = flux(HAT_BANDS);
    let allFlux = 0;
    if (past && !silent) for (let b = 0; b < BAND_COUNT; b++) allFlux += Math.max(0, c[b] - past[b]);
    allFlux /= BAND_COUNT;

    this.kick.update(kickFlux, now, dt);
    this.snare.update(snareFlux, now, dt);
    this.hat.update(hatFlux, now, dt);

    this.onsetPeak = Math.max(allFlux, this.onsetPeak * Math.exp(-dt / 4000), 0.02);
    s.onset = clamp(allFlux / this.onsetPeak);

    // ---- display spectrum: each band against its own recent peak, but never
    // against less than a third of the loudest band's, so a nearly silent band
    // can't jump to full height (that made the hills uneven).
    let loudestPeak = 0;
    for (let b = 0; b < BAND_COUNT; b++) {
      const x = Math.max(0, raw[b] || 0);
      this.peaks[b] = Math.max(x, this.peaks[b] * Math.exp(-dt / 20000), ref * 0.04);
      loudestPeak = Math.max(loudestPeak, this.peaks[b]);
    }
    for (let b = 0; b < BAND_COUNT; b++) {
      const x = Math.max(0, raw[b] || 0);
      const scale = Math.max(this.peaks[b], loudestPeak * 0.33) * 0.75;
      const target = silent ? 0 : clamp(Math.pow(x / scale, 0.8));
      const tau = target > this.display[b] ? 60 : 380;
      this.display[b] += (target - this.display[b]) * follow(dt, tau);
      s.spectrum[b] = this.display[b];
      this.displayFast[b] += (target - this.displayFast[b]) * follow(dt, target > this.displayFast[b] ? 12 : 110);
      s.spectrumFast[b] = this.displayFast[b];
      const legacyTarget = silent ? 0 : (x / ref) * 40;
      this.legacy[b] += (legacyTarget - this.legacy[b]) * follow(dt, legacyTarget > this.legacy[b] ? 30 : 160);
      s.bands["bucket" + (b + 1)] = this.legacy[b];
    }
    const avg = (from: number, to: number) => {
      let sum = 0;
      for (let b = from; b <= to; b++) sum += s.spectrum[b];
      return sum / (to - from + 1);
    };
    s.bass = avg(0, 6);
    s.mids = avg(7, 16);
    s.highs = avg(17, 24);
    s.energy = s.bass * 0.43 + s.mids * 0.37 + s.highs * 0.2;

    // ---- tempo and beat clock
    const odfValue = kickFlux * 1.6 + snareFlux + hatFlux * 0.5 + allFlux;
    this.pushOdf(odfValue, now);
    if (now - this.lastTempoAt >= TEMPO_EVERY_MS) {
      this.lastTempoAt = now;
      this.estimateTempo(now);
    }
    for (let b = 0; b < BAND_COUNT; b++) this.beatProfile[b] += c[b];
    this.beatFrames += 1;
    this.advanceBeat(now);

    // ---- the bass pulse
    s.low += (s.bass - s.low) * follow(dt, 400);
    // Breath: the raw bass (no display smoothing), between a slowly tracked
    // floor and the recent peak, so steady bass reads low and each push reads high.
    let rawBass = 0;
    for (let b = 0; b <= 6; b++) rawBass += Math.max(0, raw[b] || 0);
    rawBass /= 7;
    this.breathPeak = Math.max(rawBass, this.breathPeak * Math.exp(-dt / 6000), ref * 0.02);
    this.breathFloor += (Math.min(rawBass, this.breathFloor) - this.breathFloor) * follow(dt, 120);
    this.breathFloor += (rawBass - this.breathFloor) * follow(dt, 2500);
    const push = silent ? 0 : clamp(Math.pow(Math.max(0, rawBass - this.breathFloor * 0.85) / Math.max(1e-6, this.breathPeak - this.breathFloor * 0.85), 0.8));
    s.breath += (push - s.breath) * follow(dt, push > s.breath ? 35 : 240);
    this.updatePulse(now);
    this.updateRing();

    // ---- sections
    this.updateSection(now, dt, total);
    return s;
  }

  /** A new track: drop the old tempo so the next one locks quickly. */
  newSong(): void {
    this.state.songEpoch += 1;
    // How busy the kick is, and when it last was, belong to the old song too.
    this.songKickRate = 0;
    this.lastKickRichAt = -Infinity;
    this.odf = [];
    this.odfTime = -1;
    this.candidateBpm = 0;
    this.candidateVotes = 0;
    this.beatConfidence = 0;
    this.period = 0;
    this.slotScore = [0, 0, 0, 0];
    this.profileHistory = [null, null];
    this.tensionFor = 0;
    this.climaxRecent = [];
    this.bassFast = -120;
    this.bassHold = -120;
    this.bassRef = -120;
    this.bassPresentAt = -1;
    this.bassFullAt = -1;
    this.bassSamples = [];
    this.bassSongMax = -120;
    this.bassReturnPrevMax = -120;
    this.bassReturnGap = 0;
    this.climaxBass = -120;
    // A new song has to settle (12 s) before it can have a climax: its
    // opening isn't a drop, however hard the bass comes in.
    this.soundSince = -1;
    this.bassReturnUntil = 0;
    this.bassReturnFloor = -120;
    Object.assign(this.state.section, { tension: 0, lastClimaxAt: -Infinity, bassPresent: false, bassGapMs: 0, groove: 0, armed: false });
    Object.assign(this.state.beat, { bpm: 0, confidence: 0, locked: false, pulse: 0, nextAt: Infinity });
    this.grooveSum = 0;
    this.grooveWeight = 0;
    this.grooveBest = 0;

  }

  /**
   * The listener jumped within the same song (scrubbed or skipped ahead). The
   * tempo still holds, but the climax cooldown belongs to the part they left:
   * the drop they jumped to should be able to fire.
   */
  seek(): void {
    this.state.songEpoch += 1;
    this.climaxRecent = [];
    this.tensionFor = 0;
    this.climaxBass = -120;
    this.bassReturnUntil = 0;
    this.bassReturnFloor = -120;
    Object.assign(this.state.section, { tension: 0, lastClimaxAt: -Infinity });
  }

  reset(): void {
    const fresh = new MusicEngine();
    Object.assign(this, { ...fresh, state: this.state });
    Object.assign(this.state, fresh.state, { kick: this.kick.state, snare: this.snare.state, hat: this.hat.state });
  }

  // ---------------------------------------------------------- tempo

  private pushOdf(value: number, now: number): void {
    if (this.odfTime < 0) {
      this.odfTime = now;
      this.odfLast = value;
      return;
    }
    // Fill the fixed grid up to `now`, interpolating between frames.
    const span = now - this.odfTime;
    if (span > 500) {
      // A long gap (hidden tab): start the signal over rather than invent it.
      this.odf = [];
      this.odfTime = now;
      this.odfLast = value;
      return;
    }
    while (this.odfTime + ODF_HOP_MS <= now) {
      this.odfTime += ODF_HOP_MS;
      const mix = 1 - (now - this.odfTime) / span;
      this.odf.push(this.odfLast + (value - this.odfLast) * clamp(mix));
    }
    this.odfLast = value;
    const max = TEMPO_WINDOW_MS / ODF_HOP_MS;
    if (this.odf.length > max) this.odf.splice(0, this.odf.length - max);
  }

  private estimateTempo(now: number): void {
    const signal = this.odf;
    const n = signal.length;
    const beat = this.state.beat;
    if (n < 300 || this.state.silent) {
      this.beatConfidence *= 0.85;
      return;
    }
    let mean = 0;
    for (const v of signal) mean += v;
    mean /= n;
    const x = signal.map((v) => Math.max(0, v - mean));
    const ac = (lag: number) => {
      let sum = 0;
      for (let i = lag; i < n; i++) sum += x[i] * x[i - lag];
      return sum / (n - lag);
    };
    const energy = ac(0) || 1e-9;
    const minLag = Math.floor(60000 / MAX_BPM / ODF_HOP_MS);
    const maxLag = Math.ceil(60000 / MIN_BPM / ODF_HOP_MS);
    const acs: number[] = [];
    for (let lag = 0; lag <= Math.min(maxLag * 2, n - 50); lag++) acs.push(lag >= minLag / 2 ? ac(lag) : 0);
    const at = (lag: number) => (lag < acs.length ? acs[lag] : 0);

    const scoreAt = (lag: number) => {
      const bpm = 60000 / (lag * ODF_HOP_MS);
      // Preference for the tempos people tap along to.
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 118) / 0.8, 2));
      return (at(lag) + 0.5 * at(lag * 2)) * (0.4 + 0.6 * prior);
    };
    const peakNear = (center: number, radius: number) => {
      let best = Math.max(minLag, Math.round(center));
      for (let l = Math.round(center) - radius; l <= Math.round(center) + radius; l++) {
        if (l >= minLag && l <= maxLag && scoreAt(l) > scoreAt(best)) best = l;
      }
      return best;
    };

    let bestLag = 0;
    let bestScore = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const score = scoreAt(lag);
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }
    // Bars and half-bars repeat too; if the beat at twice this speed is also
    // strong, that's the real pulse.
    const half = Math.round(bestLag / 2);
    if (60000 / (half * ODF_HOP_MS) <= MAX_PREFERRED_BPM && half >= minLag) {
      let halfPeak = half;
      for (const l of [half - 1, half + 1]) if (at(l) > at(halfPeak)) halfPeak = l;
      if (at(halfPeak) >= 0.55 * at(bestLag)) bestLag = halfPeak;
    }
    // Continuity: music rarely changes tempo, but its rhythms imply several
    // (half time, triplets). Keep the current tempo while it still fits well.
    if (beat.bpm > 0) {
      const currentLag = peakNear(60000 / (beat.bpm * ODF_HOP_MS), 2);
      if (scoreAt(currentLag) >= 0.7 * bestScore) bestLag = currentLag;
    }
    // Sub-bin precision from the parabola through the peak.
    const a = at(bestLag - 1), b = at(bestLag), c2 = at(bestLag + 1);
    const denom = a - 2 * b + c2;
    const offset = denom !== 0 ? clamp(0.5 * (a - c2) / denom, -0.5, 0.5) : 0;
    const lag = bestLag + offset;
    const bpm = clamp(60000 / (lag * ODF_HOP_MS), MIN_BPM, MAX_BPM);
    const confidence = clamp((at(bestLag) / energy - 0.12) / 0.35);
    this.beatConfidence += (confidence - this.beatConfidence) * 0.35;

    // Hysteresis: small drifts follow smoothly, a new tempo must persist, and
    // one that's just another reading of the same rhythm (double, half,
    // triplet) must persist much longer.
    if (beat.bpm === 0 || Math.abs(bpm - beat.bpm) / beat.bpm < 0.04) {
      beat.bpm = beat.bpm === 0 ? bpm : beat.bpm + (bpm - beat.bpm) * 0.3;
      this.candidateVotes = 0;
    } else if (this.candidateBpm && Math.abs(bpm - this.candidateBpm) / this.candidateBpm < 0.04) {
      this.candidateVotes += 1;
      const ratio = bpm / beat.bpm;
      const related = [2, 0.5, 1.5, 2 / 3, 3, 1 / 3, 4 / 3, 3 / 4].some((r) => Math.abs(ratio / r - 1) < 0.05);
      if (this.candidateVotes >= (related ? 24 : 6)) {
        beat.bpm = bpm;
        this.candidateVotes = 0;
      }
    } else {
      this.candidateBpm = bpm;
      this.candidateVotes = 1;
    }
    this.period = 60000 / beat.bpm;
    this.alignPhase(x, now);
  }

  /** Find where beats fall in the onset signal and steer the clock toward it. */
  private alignPhase(x: number[], now: number): void {
    const period = this.period / ODF_HOP_MS; // in grid steps
    const n = x.length;
    const end = n - 1; // corresponds to the newest grid time
    let bestPhase = 0;
    let bestScore = -Infinity;
    const read = (pos: number) => {
      const i = Math.floor(pos);
      if (i < 0 || i >= n - 1) return 0;
      const f = pos - i;
      return x[i] * (1 - f) + x[i + 1] * f;
    };
    for (let phase = 0; phase < period; phase += 1) {
      let score = 0;
      for (let k = 0; k < 8; k++) {
        const pos = end - phase - k * period;
        // Onsets smear by a step or two; sample a small neighbourhood.
        score += (read(pos) + 0.5 * (read(pos - 1) + read(pos + 1))) * Math.pow(0.88, k);
      }
      if (score > bestScore) {
        bestScore = score;
        bestPhase = phase;
      }
    }
    const lastBeatAt = this.odfTime - bestPhase * ODF_HOP_MS - BEAT_LEAD_MS;
    let predicted = lastBeatAt + this.period;
    while (predicted < now) predicted += this.period;
    const beat = this.state.beat;
    if (!Number.isFinite(beat.nextAt) || !beat.locked) {
      beat.nextAt = predicted;
      return;
    }
    let error = predicted - beat.nextAt;
    error -= Math.round(error / this.period) * this.period;
    beat.nextAt += error * 0.4;
  }

  private updatePulse(now: number): void {
    const { kick, beat, pulse, section } = this.state;
    pulse.fired = false;
    const fire = (level: number, downbeat: boolean) => {
      pulse.fired = true;
      pulse.level = level;
      pulse.lastAt = now;
      pulse.downbeat = downbeat;
      pulse.count += 1;
      this.beatAwaitingPulse = -Infinity;
    };
    if (beat.isBeat) this.beatAwaitingPulse = now;

    if (kick.active && !this.state.silent) {
      this.recentKickStrengths.push(kick.strength);
      if (this.recentKickStrengths.length > 16) this.recentKickStrengths.shift();
      const typical = Math.max(0.25, median(this.recentKickStrengths));
      // Heights stay within a narrow band around the song's typical hit.
      const level = clamp(0.85 + 0.3 * (kick.strength / typical - 1), 0.6, 1);
      if (beat.locked && this.period > 0) {
        // Locked to the beat: only hits on (or just after) a beat count, and
        // at most one per beat, so offbeat bass notes don't add stray hills.
        const sinceBeat = now - beat.lastAt;
        const onBeat = sinceBeat < this.period * 0.3 || beat.nextAt - now < this.period * 0.12;
        if (onBeat && now - pulse.lastAt > this.period * 0.55) {
          const beatIndex = sinceBeat < this.period * 0.3 ? beat.count : beat.count + 1;
          fire(level, beatIndex % 4 === this.downbeatSlot);
        }
      } else if (now - pulse.lastAt > 220) {
        fire(level, false);
      }
    }

    // A steady groove where the kick detector missed one: keep the pulse
    // even by filling it in (a little softer) shortly after the beat.
    if (
      Number.isFinite(this.beatAwaitingPulse) &&
      now - this.beatAwaitingPulse > 70 &&
      beat.locked &&
      beat.confidence > 0.5 &&
      this.kickOnBeatShare > 0.7 &&
      (section.kind === "steady" || section.kind === "drop") &&
      now - pulse.lastAt > this.period * 0.55
    ) {
      fire(0.75, beat.count % 4 === this.downbeatSlot);
    } else if (now - this.beatAwaitingPulse > 150) {
      this.beatAwaitingPulse = -Infinity;
    }

    pulse.value = this.state.silent ? 0 : pulse.level * pulseShape(now - pulse.lastAt);
  }

  private updateRing(): void {
    const { beat, pulse, ring, section, silent } = this.state;
    ring.fired = false;
    if (silent) return;
    const onGrid = beat.locked && beat.confidence > 0.5 && this.period > 0;
    if (onGrid) {
      if (!beat.isBeat) return;
      const downbeat = beat.count % 4 === this.downbeatSlot;
      const calm = section.kind === "calm" || section.kind === "breakdown";
      const bass = section.bassPresent || this.state.low > 0.3;
      if (!bass || (calm && !downbeat)) return;
      ring.fired = true;
      ring.downbeat = downbeat;
      ring.level = clamp(0.6 + 0.4 * Math.max(this.state.low, this.state.breath), 0.6, 1);
    } else if (pulse.fired) {
      ring.fired = true;
      ring.downbeat = pulse.downbeat;
      ring.level = pulse.level;
    }
  }

  /**
   * The beat that just ended votes on whether it starts the bar: kicks and
   * chord changes say yes, a snare (the backbeat on 2 and 4) says no.
   */
  private voteDownbeat(count: number): void {
    const profile = this.beatProfile;
    if (this.beatFrames > 0) for (let b = 0; b < BAND_COUNT; b++) profile[b] /= this.beatFrames;
    // Harmony changes: compare with the beat two back, which usually has the
    // same drums (kick/snare alternate), so only the chords and bass differ.
    let change = 0;
    const twoBack = this.profileHistory[0];
    if (twoBack && this.beatFrames > 0) {
      for (let b = 3; b <= 16; b++) change += Math.abs(profile[b] - twoBack[b]);
      this.changeAverage += (change - this.changeAverage) * 0.1;
    }
    const harmonic = this.changeAverage > 0 ? Math.min(2, change / this.changeAverage) : 0;
    this.kickOnBeatShare += ((this.beatKick > 0 ? 1 : 0) - this.kickOnBeatShare) * 0.15;
    const vote = this.beatKick - 0.8 * this.beatSnare + 0.6 * Math.max(0, harmonic - 0.8);
    const slot = count % 4;
    for (let i = 0; i < 4; i++) this.slotScore[i] *= 0.95;
    this.slotScore[slot] += vote;
    const best = this.slotScore.indexOf(Math.max(...this.slotScore));
    const current = this.slotScore[this.downbeatSlot];
    if (best !== this.downbeatSlot && this.slotScore[best] > current + 0.25 + Math.abs(current) * 0.2) {
      this.downbeatSlot = best;
    }
    if (this.beatFrames > 0) this.profileHistory = [this.profileHistory[1], Float64Array.from(profile)];
    profile.fill(0);
    this.beatFrames = 0;
    this.beatKick = 0;
    this.beatSnare = 0;
  }

  private advanceBeat(now: number): void {
    const beat = this.state.beat;
    beat.confidence = this.beatConfidence;
    const wasLocked = beat.locked;
    beat.locked = beat.bpm > 0 && this.beatConfidence > (wasLocked ? 0.22 : 0.32) && !this.state.silent;
    beat.isBeat = false;
    beat.isDownbeat = false;
    if (!beat.locked || this.period <= 0) {
      beat.pulse *= 0.9;
      beat.phase = 0;
      return;
    }
    if (now - beat.nextAt > this.period) {
      // Fell far behind (dropped frames): rejoin the grid without a burst of beats.
      beat.nextAt += Math.ceil((now - beat.nextAt) / this.period) * this.period;
    }
    if (now >= beat.nextAt) {
      this.voteDownbeat(beat.count);
      beat.isBeat = true;
      beat.count += 1;
      beat.lastAt = beat.nextAt;
      beat.nextAt += this.period;
      beat.isDownbeat = beat.count % 4 === this.downbeatSlot;
    }
    // Drums heard just after a beat belong to it (the clock runs a little ahead).
    if (now - beat.lastAt < this.period * 0.3) {
      if (this.state.kick.active) this.beatKick = Math.max(this.beatKick, this.state.kick.strength);
      if (this.state.snare.active) this.beatSnare = Math.max(this.beatSnare, this.state.snare.strength);
    }
    beat.phase = clamp((now - beat.lastAt) / this.period, 0, 0.999);
    const inBar = (((beat.count - this.downbeatSlot) % 4) + 4) % 4;
    beat.barPhase = (inBar + beat.phase) / 4;
    beat.pulse = Math.exp(-(now - beat.lastAt) / (this.period * 0.28)) * clamp(beat.confidence * 1.5);
  }

  // -------------------------------------------------------- sections

  private updateSection(now: number, dt: number, total: number): void {
    const s = this.state;
    const section = s.section;
    // Loudness in dB: trends are differences, so the playback volume cancels
    // out, and unlike the auto-levelled values a quiet passage stays quiet.
    if (!s.silent) {
      const level = 20 * Math.log10(Math.max(total, 1e-6));
      if (this.soundSince < 0) {
        this.short = this.medium = this.long = level;
        this.peakHold = this.climaxFast = this.climaxSlow = this.climaxLoudest = level;
        this.loudest = level;
      }
      // Peaks held and sinking 6 dB/s: kicks every half second barely dent it.
      this.peakHold = Math.max(level, this.peakHold - dt * 0.006);
      // Averages warm up with the song: early on they're the mean so far.
      const heard = this.soundSince < 0 ? dt : now - this.soundSince + dt;
      this.short += (level - this.short) * follow(dt, Math.min(500, heard));
      this.medium += (level - this.medium) * follow(dt, Math.min(3000, heard));
      this.long += (level - this.long) * follow(dt, Math.min(15000, heard));
      this.climaxFast += (this.peakHold - this.climaxFast) * follow(dt, 80);
      this.climaxSlow += (this.peakHold - this.climaxSlow) * follow(dt, Math.min(3000, heard));

      // The loudest recent passage, sinking ~1 dB per 5 s once the song calms.
      this.loudest = Math.max(this.medium, this.loudest - dt / 5000);
    }
    section.intensity = clamp(1 - (this.loudest - this.medium) / 12);
    section.trend = (this.medium - this.long) / 6;
    if (s.kick.rate >= 1) this.lastKickRichAt = now;
    // A brief silence (the dead stop before a drop) doesn't restart the song;
    // 3 s of silence does, through newSong().
    if (!s.silent && this.soundSince < 0) this.soundSince = now;
    // How busy the kick usually is in this song (held through breakdowns).
    const holdTau = section.kind === "breakdown" ? 600000 : 60000;
    this.songKickRate = Math.max(s.kick.rate, this.songKickRate * Math.exp(-dt / holdTau));
    // Energy always rises as a song starts; only judge builds once it has settled.
    const settled = this.soundSince >= 0 && now - this.soundSince > ENGINE_TUNING.settleMs;

    const set = (kind: SectionKind) => {
      if (section.kind !== kind) {
        section.kind = kind;
        section.since = now;
      }
    };
    const dwell = now - section.since;

    this.updateClimax(now, dt, settled);
    if (s.silent) return set("silent");
    const kicksThinned = s.kick.rate < this.songKickRate * 0.6;
    if (settled && section.trend > 0.25 && kicksThinned) this.buildFor += dt;
    else this.buildFor = Math.max(0, this.buildFor - dt * 2);

    // The kick returning in force after a build or breakdown is the drop.
    const kicksBack =
      s.kick.active && s.kick.strength > 0.4 && s.kick.rate >= this.songKickRate * 0.45;
    // (The kick returning alone isn't a Fun Mode climax: in training, that
    // fired on breakdowns that came back weaker than the song's peak. The bass
    // returning in full is; see updateBass.)
    if ((section.kind === "build" || section.kind === "breakdown") && kicksBack && dwell > 2000) {
      return set("drop");
    }
    if (section.kind === "drop" && dwell < 7000) return;
    if (this.buildFor > 1500) return set("build");
    // A breakdown lasts until the kicks genuinely return, not just a stray hit.
    if (section.kind === "breakdown" && s.kick.rate < this.songKickRate * 0.6) return;
    const hadKicksRecently = now - this.lastKickRichAt < 30000;
    const kicksGone = s.kick.rate < Math.min(0.75, this.songKickRate * 0.35);
    if (hadKicksRecently && kicksGone && dwell > 1500) return set("breakdown");
    if (s.beat.locked && s.kick.rate >= 0.75) return set("steady");
    if (dwell > 1500 || section.kind === "silent") set("calm");
  }

  // -------------------------------------------------------- climaxes

  /**
   * Tension builds while the music is held back: noticeably quieter than its
   * peak (a verse, a breakdown) or steadily getting louder (a build). The
   * climax is the moment it breaks: loudness jumps within a fraction of a
   * second to the song's peak or beyond.
   */
  private updateClimax(now: number, dt: number, settled: boolean): void {
    this.updateGroove(dt);
    const section = this.state.section;
    section.climax = false;
    const bassReturned = this.updateBass(now, dt, settled);
    if (!settled) this.climaxLoudest = this.climaxSlow;
    else if (!this.state.silent) this.climaxLoudest = Math.max(this.climaxSlow, this.climaxLoudest - dt / 5000);
    if (this.state.silent || !settled) {
      this.tensionFor = Math.max(0, this.tensionFor - dt);
    } else {
      const heldBack = this.climaxLoudest - this.climaxSlow >= 3.5;
      const rising = section.trend > 0.25;
      if (heldBack || rising) this.tensionFor = Math.min(20000, this.tensionFor + dt);
      else this.tensionFor = Math.max(0, this.tensionFor - dt * 0.5);
    }
    // Full tension after ~8 s held back.
    section.tension = clamp(this.tensionFor / 8000);

    // The bass detector does its own settling (it allows a big early drop).
    if (bassReturned && !this.state.silent) {
      const sinceLast = now - section.lastClimaxAt;
      const bigger =
        ENGINE_TUNING.biggerDrop &&
        sinceLast >= ENGINE_TUNING.biggerDropMinMs &&
        this.bassReturnGap >= ENGINE_TUNING.biggerDropGapMs &&
        (this.bassFast >= this.climaxBass + ENGINE_TUNING.biggerDropDb || this.bassFast >= this.bassReturnPrevMax - 1);
      this.fireClimax(now, 0.9 + 0.1 * section.tension, "bass", bigger);
      return;
    }
    if (!settled || this.state.silent) return;
    // While the bass is away in a bass-driven song (a build, a breakdown),
    // wait for it: the drop is when it comes back, not a loud moment before.
    if (section.bassGapMs > 750) {
      this.climaxRecent = [];
      return;
    }
    // Sudden: well above the typical level of the 0.4-1.5 s before, and at
    // least as loud as its loudest moment. (Comparing with the typical level,
    // not the last kick's peak, catches a break that lands between kicks; a
    // gradual crescendo or one loud bar among others doesn't qualify.)
    this.climaxRecent.push({ at: now, level: this.climaxFast });
    while (this.climaxRecent.length > 0 && now - this.climaxRecent[0].at > 2500) this.climaxRecent.shift();
    const before: number[] = [];
    for (const r of this.climaxRecent) if (now - r.at >= 400 && now - r.at <= 1500) before.push(r.level);
    if (before.length < 10) return;
    before.sort((x, y) => x - y);
    const typical = before[Math.floor(before.length / 2)];
    const loudestBefore = before[before.length - 1];
    const atPeak = this.climaxFast >= this.climaxLoudest - 0.5 && this.climaxFast >= loudestBefore - 0.5;
    // With a beat: compare with the same point one and two beats earlier, which
    // cancels the drum pattern, so a break between two kicks counts at once.
    // (Levels are on the analyser's compressed scale: this way a steady song
    // reaches ~1.8, a slow crescendo ~2.4, a real break 4+. Against the
    // typical level, used without a beat: ~3.1, ~3.5 and 7+.)
    let jump = this.climaxFast - typical;
    let needed = ENGINE_TUNING.releaseJump + 1;
    if (this.state.beat.locked && this.period > 0) {
      const sameAs = (ago: number) => {
        let level = -Infinity;
        for (const r of this.climaxRecent) if (Math.abs(now - ago - r.at) < 25) level = Math.max(level, r.level);
        return level;
      };
      const samePoint = Math.max(sameAs(this.period), sameAs(2 * this.period));
      if (Number.isFinite(samePoint)) {
        jump = this.climaxFast - samePoint;
        needed = ENGINE_TUNING.releaseJump;
      }
    }
    // Needs a real build first (~6 s held back): in training, releases after
    // short or mild builds were false alarms.
    if (ENGINE_TUNING.releases && jump >= needed && atPeak && section.tension >= ENGINE_TUNING.releaseTension) {
      this.fireClimax(now, clamp(0.5 + (jump - needed) / 6 + 0.25 * section.tension), "release");
    }
  }

  /**
   * Follow the sub-bass (20-90 Hz). Returns true when it comes back in full
   * after a gap: the drop in most electronic and pop music. Learned from Fun
   * Mode training:
   * - The build strips the bass out (often under a riser), or everything stops
   *   for a beat or two; the drop is the bass landing. At the drop the bass
   *   jumps 20-40 dB while overall loudness may barely move.
   * - Gaps can be short: 1.5-2 s stops count as much as a 15 s build.
   * - It has to come back at the song's full bass level: a breakdown that
   *   returns at half strength isn't a drop.
   */
  private updateBass(now: number, dt: number, settled: boolean): boolean {
    const section = this.state.section;
    const input = this.state.input;
    const low = ((input[0] || 0) + (input[1] || 0) + (input[2] || 0)) / 3;
    const db = 20 * Math.log10(low + 1e-3);
    const songMaxBefore = this.bassSongMax;
    if (!this.state.silent) this.bassSongMax = Math.max(this.bassSongMax, db);
    // Before the song has settled (its first 12 s), the intro's bass coming in
    // looks just like a drop. An early drop counts only if the bass lands at
    // least earlyDropDb above anything earlier in the song (the "real" bass
    // arriving), and not in the first 4 s.
    const songMs = this.soundSince >= 0 ? now - this.soundSince : 0;
    const allowed = (level: number) =>
      settled || (songMs >= ENGINE_TUNING.earlyMinMs && level >= this.bassReturnPrevMax + ENGINE_TUNING.earlyDropDb);
    const lastSample = this.bassSamples[this.bassSamples.length - 1];
    if (!lastSample || now - lastSample.at >= 30) this.bassSamples.push({ at: now, db });
    while (this.bassSamples.length > 0 && now - this.bassSamples[0].at > 2600) this.bassSamples.shift();
    // Fast peak hold (60 dB/s) to see the return; a slower one (20 dB/s) for
    // "is the bass playing", so the space between bass notes isn't a gap.
    this.bassFast = Math.max(db, this.bassFast - 0.06 * dt);
    this.bassHold = Math.max(db, this.bassHold - 0.02 * dt);
    // The song's full bass level: its loudest recently, sinking 0.5 dB/s.
    const reference = Math.max(-120, this.bassRef - 0.0005 * dt);
    this.bassRef = Math.max(this.bassFast, reference);
    section.bassPresent = !this.state.silent && this.bassHold >= reference - ENGINE_TUNING.bassPresentDb;
    if (section.bassPresent) this.bassPresentAt = now;
    section.bassGapMs = section.bassPresent || this.bassPresentAt < 0 ? 0 : now - this.bassPresentAt;

    // A drop: the bass back at full strength (within 8 dB of the song's full
    // level) after 1.2 s or more without it, at least bassDropDb above its
    // typical level just before. (The gap is measured from full strength, not
    // mere presence, so bass blips during a build don't cut it short.)
    // It takes a moment to reach full strength, so judge the 1.2 s after it
    // comes back against the gap before.
    if (now < this.bassReturnUntil) {
      if (allowed(this.bassFast) && this.bassFast >= reference - ENGINE_TUNING.bassFullDb && this.bassFast - this.bassReturnFloor >= ENGINE_TUNING.bassDropDb) {
        this.bassReturnUntil = 0;
        this.bassFullAt = now;
        return true;
      }
      if (this.bassFast >= reference - ENGINE_TUNING.bassFullDb) this.bassFullAt = now;
      return false;
    }
    const full = !this.state.silent && this.bassFast >= reference - ENGINE_TUNING.bassFullDb;
    if (!full) return false;
    if (this.bassFullAt >= 0 && now - this.bassFullAt >= ENGINE_TUNING.bassGapMs) {
      this.bassReturnGap = now - this.bassFullAt;
      this.bassReturnUntil = now + 1200;
      this.bassReturnFloor = this.bassTypical(now);
      this.bassReturnPrevMax = songMaxBefore;
      this.bassFullAt = now;
      return allowed(this.bassFast) && this.bassFast - this.bassReturnFloor >= ENGINE_TUNING.bassDropDb ? ((this.bassReturnUntil = 0), true) : false;
    }
    this.bassFullAt = now;
    return false;
  }

  /** The bass's median level over the 2.4 s before now (ignoring the last 100 ms). */
  private bassTypical(now: number): number {
    const levels = this.bassSamples.filter((sample) => now - sample.at >= 100).map((sample) => sample.db);
    if (levels.length === 0) return 0;
    levels.sort((a, b) => a - b);
    return levels[Math.floor(levels.length / 2)];
  }

  /** Keep the song's groove average and whether that arms its climaxes. */
  private updateGroove(dt: number): void {
    const section = this.state.section;
    const mode = ENGINE_TUNING.gateMode;
    if (!this.state.silent && (mode !== 2 || section.bassPresent)) {
      const keep = Math.exp(-dt / ENGINE_TUNING.gateTauMs);
      this.grooveSum = this.grooveSum * keep + this.state.beat.confidence * (1 - keep);
      this.grooveWeight = this.grooveWeight * keep + (1 - keep);
    }
    const average = this.grooveWeight > 0 ? this.grooveSum / this.grooveWeight : 0;
    // Hold the best only once the average has had ~10 s to settle.
    if (mode === 1) this.grooveBest = this.grooveWeight > 0.28 ? Math.max(this.grooveBest, average) : 0;
    section.groove = mode === 1 ? this.grooveBest : average;
    // Too early to judge (under ~10 s of sound): leave it to the early-drop
    // rule, which already demands bass far bigger than anything before it.
    const judged = this.grooveWeight > 0.28;
    section.armed = !judged || section.groove >= ENGINE_TUNING.gateGroove;
  }

  private fireClimax(now: number, strength: number, kind: ClimaxKind, override = false): void {
    const section = this.state.section;
    // Songs without a steady groove (lofi, acoustic, ballads) get no big
    // moments. In whole-song training their swells and bass entries looked
    // just like the moments wanted in dance songs, and were all unwanted.
    if (!section.armed) return;
    if (!override && now - section.lastClimaxAt < ENGINE_TUNING.climaxGapMs) return;
    this.climaxBass = this.bassFast;
    section.climax = true;
    section.climaxKind = kind;
    section.climaxStrength = clamp(strength);
    section.lastClimaxAt = now;
    this.tensionFor = 0;
    section.tension = 0;
  }
}
