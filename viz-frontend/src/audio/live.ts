// The app's one running music engine. Audio capture feeds it every animation
// frame; the canvas, effects and Fun Mode read the same MusicState.
import { MusicEngine, type MusicState } from "./engine";

const engine = new MusicEngine();
const listeners = new Set<(music: MusicState) => void>();

export function feedMusic(bands: ArrayLike<number>, now: number): MusicState {
  const music = engine.update(bands, now);
  listeners.forEach((listener) => listener(music));
  return music;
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

/** Forget the current song's tempo (a new track started). */
export function musicNewSong(): void {
  engine.newSong();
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
