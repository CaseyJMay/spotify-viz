// The app's one running music engine. Audio capture feeds it every animation
// frame; the canvas, effects and Fun Mode read the same MusicState.
import { MusicEngine, type MusicState } from "./engine";

const engine = new MusicEngine();
const listeners = new Set<(music: MusicState) => void>();
const inputListeners = new Set<(bands: ArrayLike<number>, now: number) => void>();

// One-frame events (a beat, a bass hit, a ring) that happened during catch-up
// analysis, carried into the next drawn frame so visuals that read getMusic()
// once per frame don't miss them.
const carried = {
  beat: false,
  downbeat: false,
  climax: false,
  hits: { kick: false, snare: false, hat: false },
  pulse: null as null | { level: number; downbeat: boolean },
  ring: null as null | { level: number; downbeat: boolean },
};
const HITS = ["kick", "snare", "hat"] as const;

/**
 * Analyse one moment. `catchingUp` marks the extra moments analysed between
 * slow frames; their one-frame events are carried to the next real frame.
 */
export function feedMusic(bands: ArrayLike<number>, now: number, catchingUp = false): MusicState {
  inputListeners.forEach((listener) => listener(bands, now));
  const music = engine.update(bands, now);
  listeners.forEach((listener) => listener(music));
  if (catchingUp) {
    if (music.beat.isBeat) carried.beat = true;
    if (music.beat.isDownbeat) carried.downbeat = true;
    if (music.section.climax) carried.climax = true;
    for (const hit of HITS) if (music[hit].active) carried.hits[hit] = true;
    if (music.pulse.fired) carried.pulse = { level: music.pulse.level, downbeat: music.pulse.downbeat };
    if (music.ring.fired) carried.ring = { level: music.ring.level, downbeat: music.ring.downbeat };
    return music;
  }
  if (carried.beat) music.beat.isBeat = true;
  if (carried.downbeat) music.beat.isDownbeat = true;
  if (carried.climax) music.section.climax = true;
  for (const hit of HITS) if (carried.hits[hit]) music[hit].active = true;
  if (carried.pulse && !music.pulse.fired) Object.assign(music.pulse, { fired: true }, carried.pulse);
  if (carried.ring && !music.ring.fired) Object.assign(music.ring, { fired: true }, carried.ring);
  carried.beat = carried.downbeat = carried.climax = false;
  carried.hits.kick = carried.hits.snare = carried.hits.hat = false;
  carried.pulse = carried.ring = null;
  return music;
}

/**
 * A frame drawn with no new moment analysed (another screen, between network
 * updates): the last moment's one-frame events already happened, so clear them
 * rather than see the same beat twice.
 */
export function clearMusicEvents(): void {
  const music = engine.state;
  music.beat.isBeat = music.beat.isDownbeat = false;
  music.pulse.fired = music.ring.fired = false;
  music.section.climax = false;
  for (const hit of HITS) music[hit].active = false;
}

/** The latest analysis. Safe to read every frame; don't keep references. */
export function getMusic(): MusicState {
  return engine.state;
}

/** Called once per analysed frame, so single-frame events (beats, hits) aren't missed. */
export function onMusicFrame(listener: (music: MusicState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every moment analysed, before the engine sees it (another screen runs its own engine on them). */
export function onMusicInput(listener: (bands: ArrayLike<number>, now: number) => void): () => void {
  inputListeners.add(listener);
  return () => inputListeners.delete(listener);
}

/** Forget the current song's tempo (a new track started). */
export function musicNewSong(): void {
  engine.newSong();
}

/** The listener jumped within the same song: clear the climax cooldown. */
export function musicSeek(): void {
  engine.seek();
}

export function resetMusic(): void {
  engine.reset();
}

// Inspection hook for debugging: open the app with ?debug=engine, or run the
// desktop app with VIZJAM_DEBUG=engine, then read window.__vizjamMusic().
if (typeof window !== "undefined") {
  const bridgeDebug = (window as unknown as { vizjam?: { debug?: string[] } }).vizjam?.debug ?? [];
  if (/[?&]debug=engine\b/.test(window.location.search) || bridgeDebug.includes("engine")) {
    (window as unknown as { __vizjamMusic?: () => MusicState }).__vizjamMusic = getMusic;
    (window as unknown as { __vizjamEngine?: MusicEngine }).__vizjamEngine = engine;
  }
}
