// The other end of "Watch on another screen": this page is running on a TV or
// tablet, served by the VizJam desktop app on the same network. Instead of
// listening to audio itself, it receives the computer's analysis (each moment's
// 25 levels with the computer's clock) and runs its own music engine on it, so
// beats, drops and Fun Mode land exactly as they do on the computer. The song
// and the look chosen in Settings come along too.
import { useEffect, useState } from "react";
import { clearMusicEvents, feedMusic, resetMusic } from "../audio/live";
import { BUCKET_COUNT } from "../audio/buckets";
import type { Bands, Song } from "../types";
import type { NativeTrack } from "../native/bridge";
import { toSong } from "../hooks/useNativeTrack";

import { IS_SCENE, IS_SCREEN } from "./mode";

export { IS_SCREEN };

export interface RemoteLook {
  config: Record<string, unknown>;
  funMode: boolean;
}

interface RemoteState {
  /** The stream is open. */
  connected: boolean;
  /** It has been open at least once (so a drop is "reconnecting", not "connecting"). */
  everConnected: boolean;
  /** The computer's name, e.g. "Caseys-MBP". */
  computer: string;
  track: NativeTrack;
  look: RemoteLook | null;
}

let state: RemoteState = {
  connected: false,
  everConnected: false,
  computer: "",
  track: { state: "not-running" },
  look: null,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<RemoteState>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

// Moments waiting for the next drawn frame, on this screen's clock.
const queue: { at: number; levels: number[] }[] = [];
// This screen's clock minus the computer's. Tracks the quickest delivery seen,
// so network hiccups don't push the music later.
let offset: number | null = null;
let lastArrival = 0;
let lastFed = 0;
let latest: number[] = new Array(BUCKET_COUNT).fill(0);
let source: EventSource | null = null;

function onFeed(raw: string): void {
  let batch: { t: number[]; b: number[][] };
  try {
    batch = JSON.parse(raw);
  } catch {
    return;
  }
  if (!batch.t?.length) return;
  const arrival = performance.now();
  const sample = arrival - batch.t[batch.t.length - 1];
  if (offset === null || Math.abs(sample - offset) > 2000) {
    // First moments, or the computer's page restarted (a new clock).
    offset = sample;
    queue.length = 0;
    resetMusic();
  } else if (sample < offset) {
    offset = sample;
  } else {
    // Drift slowly towards the typical delay, so clocks that run at slightly
    // different speeds stay matched.
    offset += (sample - offset) * 0.002;
  }
  lastArrival = arrival;
  for (let i = 0; i < batch.t.length; i++) queue.push({ at: batch.t[i] + offset, levels: batch.b[i] });
}

export function connectRemote(): void {
  if (source || !IS_SCREEN) return;
  source = new EventSource(IS_SCENE ? "/v1/stream?scene=1" : "/v1/stream");
  source.addEventListener("hello", (event) => {
    let computer = "";
    try {
      computer = JSON.parse((event as MessageEvent).data).computer || "";
    } catch {
      // Keep it blank.
    }
    offset = null;
    queue.length = 0;
    resetMusic();
    set({ connected: true, everConnected: true, computer });
  });
  source.addEventListener("track", (event) => {
    try {
      set({ track: JSON.parse((event as MessageEvent).data) });
    } catch {
      // Ignore a malformed message.
    }
  });
  source.addEventListener("look", (event) => {
    try {
      set({ look: JSON.parse((event as MessageEvent).data) });
    } catch {
      // Ignore a malformed message.
    }
  });
  source.addEventListener("feed", (event) => onFeed((event as MessageEvent).data));
  // EventSource reconnects by itself; just show that it's trying.
  source.onerror = () => {
    if (state.connected) set({ connected: false });
  };
}

const values = new Float64Array(BUCKET_COUNT);
const SILENT = new Array(BUCKET_COUNT).fill(0);

/**
 * Feed the engine everything that arrived since the last frame. Call once per
 * drawn frame, before reading the music state.
 */
export function pumpRemoteMusic(now: number): void {
  if (!IS_SCREEN) return;
  // After a long gap (the page was in the background) skip the backlog rather
  // than replaying seconds of music in one frame.
  if (queue.length > 90) queue.splice(0, queue.length - 90);
  if (queue.length) {
    for (let i = 0; i < queue.length; i++) {
      const moment = queue[i];
      if (moment.at <= lastFed) continue;
      for (let k = 0; k < BUCKET_COUNT; k++) values[k] = moment.levels[k] || 0;
      feedMusic(values, moment.at, i < queue.length - 1);
      lastFed = moment.at;
    }
    latest = queue[queue.length - 1].levels;
    queue.length = 0;
    return;
  }
  // No new moment this frame (the screen redraws faster than updates arrive).
  clearMusicEvents();
  // Nothing has arrived for a while (connection lost, the computer asleep):
  // let the music fade out instead of freezing mid-beat.
  if (now - lastArrival > 500 && now > lastFed) {
    feedMusic(SILENT, now);
    lastFed = now;
    latest = SILENT;
  }
}

function useRemoteState(): RemoteState {
  const [snapshot, setSnapshot] = useState(state);
  useEffect(() => {
    const listener = () => setSnapshot(state);
    listeners.add(listener);
    connectRemote();
    setSnapshot(state);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return snapshot;
}

/** Stands in for useNativeTrack on the other screen. */
export function useRemoteTrack() {
  const remote = useRemoteState();
  const track = remote.track;
  const song: Song = toSong(track);
  return {
    available: true,
    // While the computer can't be reached, say so instead of a stale song.
    spotifyRunning: remote.connected && track.state !== "not-running",
    song,
    isPlaying: track.state === "playing",
    // The other screen only watches; playback stays on the computer.
    control: () => {},
  };
}

/** Connection, the computer's name and the look chosen on it. */
export function useRemote() {
  return useRemoteState();
}

/** Stands in for useAudioCapture on the other screen: a slow copy of the levels. */
export function useRemoteAudio(_capturePcm = false) {
  const [bands, setBands] = useState<Bands>({});
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next: Bands = {};
      for (let i = 0; i < BUCKET_COUNT; i++) next[`bucket${i + 1}`] = latest[i] || 0;
      setBands(next);
    }, 2000); // only diagnostics read these here, and each one redraws the page
    return () => window.clearInterval(timer);
  }, []);
  return {
    bands,
    status: "capturing" as const,
    error: null as string | null,
    captureStream: null as MediaStream | null,
    subscribePcm: (_listener: unknown) => () => {},
    start: async () => {},
  };
}
