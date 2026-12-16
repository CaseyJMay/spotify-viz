// Beat sync for Fun Mode's GIFs: play each loop slightly faster or slower so
// one pass spans a whole number of beats, and lock it to the engine's beat so
// the motion hits on the beat for as long as the GIF is on screen.

/** How far a loop may be sped up or slowed down before it looks wrong. */
// A range just over 2x wide, so some whole number of beats always fits.
export const MIN_RATE = 0.7;
export const MAX_RATE = 1.42;
// Half a beat lets very short loops (a quick headbang) play twice per beat.
const BEATS_PER_LOOP = [0.5, 1, 2, 4, 8, 16];

export interface GifTimeline {
  /** Each frame's duration in ms. */
  durations: number[];
  /** Start time of each frame within the loop, in ms. */
  starts: number[];
  /** Whole loop length in ms. */
  total: number;
}

export function makeTimeline(durations: number[]): GifTimeline {
  // Browsers treat very short GIF frame delays as 100 ms; match them.
  const fixed = durations.map((d) => (d > 10 ? d : 100));
  const starts: number[] = [];
  let total = 0;
  for (const d of fixed) {
    starts.push(total);
    total += d;
  }
  return { durations: fixed, starts, total };
}

/**
 * How many beats one pass of the loop should span at this tempo, and the
 * playback rate that takes. Picks the whole number of beats needing the least
 * change in speed; null when every choice would look too fast or too slow.
 */
export function chooseBeatsPerLoop(loopMs: number, beatMs: number): { beats: number; rate: number } | null {
  if (!(loopMs > 0) || !(beatMs > 0)) return null;
  let best: { beats: number; rate: number } | null = null;
  for (const beats of BEATS_PER_LOOP) {
    const rate = loopMs / (beats * beatMs);
    if (rate < MIN_RATE || rate > MAX_RATE) continue;
    if (!best || Math.abs(Math.log(rate)) < Math.abs(Math.log(best.rate))) best = { beats, rate };
  }
  return best;
}

/**
 * Where in the loop to be (0..1).
 * - Locked to the beat: `beatsElapsed` counts beats since the GIF landed
 *   (whole beats plus the fraction into the current one), so the loop's
 *   `beatAt` point falls exactly on every `beats`-th beat.
 * - Otherwise: free-running at natural speed.
 */
export function loopPosition(opts: {
  beatsElapsed: number | null;
  beats: number | null;
  elapsedMs: number;
  loopMs: number;
  beatAt?: number;
}): number {
  const offset = opts.beatAt ?? 0;
  const raw =
    opts.beatsElapsed !== null && opts.beats
      ? opts.beatsElapsed / opts.beats
      : opts.elapsedMs / opts.loopMs;
  return (((raw + offset) % 1) + 1) % 1;
}

/** The frame showing at a position (0..1) in the loop. */
export function frameAt(timeline: GifTimeline, position: number): number {
  const t = position * timeline.total;
  let lo = 0;
  let hi = timeline.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timeline.starts[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
