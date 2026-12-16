import { useCallback, useEffect, useRef, useState } from "react";
import {
  createFunDirectorState,
  updateFunDirector,
  type FunDirectorTelemetry,
  type FunMoment,
} from "../funMode/director";
import { MusicEngine } from "../audio/engine";
import type { FunLabObservation } from "../funMode/labTypes";
import { TakeRecorder, TAKE_START_SLACK_MS, takeToJson, type SongTake, type SongTakeSong } from "../funMode/songTake";
import type { Song } from "../types";
import type { PcmCaptureListener } from "./useAudioCapture";

// Fun Mode training. While a song plays, the person marks the moments that
// deserve a GIF (and which one), and rates the moments VizJam picks itself.
// Each mark saves the 20 s that led up to it and 5 s after: the audio, plus
// every frame of the engine's analysis. Exported, these show what the music
// looks like before a drop or a swell, so the detector can learn from them.

/** How the person judged a moment VizJam fired on its own. */
export type FunLabRating = "good" | "early" | "late" | "false";

export interface FunLabFrame {
  offsetMs: number;
  bands: number[];
  tempoBpm: number;
  telemetry: FunDirectorTelemetry;
  moment: FunMoment | null;
}

export interface FunLabExample {
  id: string;
  createdAt: string;
  /** "marked": the person said "here!"; "rated": they judged VizJam's own pick. */
  source: "marked" | "rated";
  /** The GIF they chose for the moment (null for a rated pick with no GIF chosen). */
  gif: string | null;
  rating?: FunLabRating;
  detected: FunMoment | null;
  song: Pick<Song, "title" | "artists"> | null;
  /** Where the mark falls in the clip. */
  markerOffsetMs: number;
  durationMs: number;
  /** Position in the song at the mark, when the Mac app knows it. */
  songPositionMs: number | null;
  audio: Blob | null;
  audioSampleRate: number;
  frames: FunLabFrame[];
}

export interface FunLabTrigger {
  id: string;
  at: number;
  moment: FunMoment;
  rated: FunLabRating | null;
}

export interface FunLabReplayResult {
  moments: Array<{ offsetMs: number; moment: FunMoment }>;
}

interface TimedFrame extends Omit<FunLabFrame, "offsetMs"> {
  at: number;
}

interface AudioChunk {
  startedAt: number;
  endedAt: number;
  samples: Float32Array;
  sampleRate: number;
}

interface PendingExample {
  id: string;
  markerAt: number;
  source: FunLabExample["source"];
  gif: string | null;
  rating?: FunLabRating;
  detected: FunMoment | null;
  song: Pick<Song, "title" | "artists"> | null;
  songPositionMs: number | null;
}

const DB_NAME = "vizjam-fun-mode-lab";
// Version 2 keeps marked moments in their own store; the old Lab's examples
// (Bass/Groove/Fast/Cute labels) are left where they were. Version 3 adds
// whole-song takes.
const DB_VERSION = 3;
const STORE_NAME = "moments";
const SONG_STORE = "songs";
export const PRE_ROLL_MS = 20000;
export const POST_ROLL_MS = 5000;
const RETENTION_MS = PRE_ROLL_MS + POST_ROLL_MS + 5000;
const EXPORT_SAMPLE_RATE = 16000;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains(SONG_STORE)) {
        database.createObjectStore(SONG_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the training database."));
  });
}

async function readExamples(): Promise<FunLabExample[]> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => {
      database.close();
      resolve((request.result as FunLabExample[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not read saved moments."));
    };
  });
}

async function readTakes(): Promise<SongTake[]> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(SONG_STORE, "readonly").objectStore(SONG_STORE).getAll();
    request.onsuccess = () => {
      database.close();
      resolve((request.result as SongTake[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not read saved songs."));
    };
  });
}

async function change(run: (store: IDBObjectStore) => void, storeName = STORE_NAME): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    run(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the moment."));
  });
  database.close();
}

function makeId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function concatenateAudio(chunks: AudioChunk[], from: number, to: number): { samples: Float32Array; sampleRate: number } {
  const matching: Float32Array[] = [];
  let sampleRate = 0;
  let length = 0;
  for (const chunk of chunks) {
    if (chunk.endedAt <= from || chunk.startedAt >= to) continue;
    sampleRate ||= chunk.sampleRate;
    const duration = chunk.endedAt - chunk.startedAt;
    const startRatio = Math.max(0, (from - chunk.startedAt) / duration);
    const endRatio = Math.min(1, (to - chunk.startedAt) / duration);
    const startIndex = Math.max(0, Math.floor(startRatio * chunk.samples.length));
    const endIndex = Math.min(chunk.samples.length, Math.ceil(endRatio * chunk.samples.length));
    const slice = chunk.samples.slice(startIndex, endIndex);
    matching.push(slice);
    length += slice.length;
  }
  const samples = new Float32Array(length);
  let offset = 0;
  for (const chunk of matching) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  return { samples, sampleRate };
}

function resample(samples: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (!samples.length || !sourceRate || sourceRate === targetRate) return samples;
  const ratio = sourceRate / targetRate;
  const output = new Float32Array(Math.floor(samples.length / ratio));
  for (let index = 0; index < output.length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((index + 1) * ratio)));
    let total = 0;
    for (let sourceIndex = start; sourceIndex < end; sourceIndex += 1) total += samples[sourceIndex];
    output[index] = total / (end - start);
  }
  return output;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

async function blobToBase64(blob: Blob | null): Promise<string | null> {
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const blockSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + blockSize));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

export function replayFunLabExample(example: FunLabExample): FunLabReplayResult {
  // Run the recorded bands back through a fresh engine, then the director.
  const engine = new MusicEngine();
  const state = createFunDirectorState(-60000);
  const moments: FunLabReplayResult["moments"] = [];
  for (const frame of example.frames) {
    const moment = updateFunDirector(state, engine.update(frame.bands, frame.offsetMs), frame.offsetMs);
    if (moment) moments.push({ offsetMs: frame.offsetMs, moment });
  }
  return { moments };
}

export function useFunModeLab(
  enabled: boolean,
  captureStream: MediaStream | null,
  song: Song | null,
  subscribePcm: (listener: PcmCaptureListener) => () => void
) {
  const [examples, setExamples] = useState<FunLabExample[]>([]);
  const [recentTriggers, setRecentTriggers] = useState<FunLabTrigger[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [audioReady, setAudioReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const audioChunksRef = useRef<AudioChunk[]>([]);
  const framesRef = useRef<TimedFrame[]>([]);
  const pendingRef = useRef(new Map<string, number>());
  const songRef = useRef(song);
  songRef.current = song;
  // Whole-song recording.
  const [takes, setTakes] = useState<SongTake[]>([]);
  const [recording, setRecording] = useState<{ title: string; elapsedMs: number; marks: number } | null>(null);
  const [takeNote, setTakeNote] = useState<string | null>(null);
  const takeRef = useRef<TakeRecorder | null>(null);
  const takeTrackRef = useRef<{ identity: string; positionMs: number | null }>({ identity: "", positionMs: null });
  const recordingShownAtRef = useRef(0);

  /** The song, and where in it `at` was (rated picks are rated a while after they fire). */
  const songInfo = (at: number) => {
    const current = songRef.current;
    if (!current) return { song: null, songPositionMs: null };
    // progress is a 0..1 fraction of the track; duration (seconds) is known in the Mac app.
    const nowMs = current.progress >= 0 && current.duration ? current.progress * current.duration * 1000 : null;
    return {
      song: { title: current.title, artists: current.artists },
      songPositionMs: nowMs === null ? null : Math.max(0, Math.round(nowMs - (performance.now() - at))),
    };
  };

  useEffect(() => {
    if (!enabled) return;
    readExamples()
      .then(setExamples)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
    readTakes()
      .then(setTakes)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !captureStream?.getAudioTracks().length) {
      setAudioReady(false);
      return;
    }
    audioChunksRef.current = [];
    const unsubscribe = subscribePcm((chunk) => {
      const startedAt = chunk.endedAt - (chunk.samples.length / chunk.sampleRate) * 1000;
      audioChunksRef.current.push({ startedAt, endedAt: chunk.endedAt, samples: chunk.samples, sampleRate: chunk.sampleRate });
      takeRef.current?.addAudio(chunk.samples, chunk.sampleRate, chunk.endedAt);
      const cutoff = chunk.endedAt - RETENTION_MS;
      while (audioChunksRef.current.length && audioChunksRef.current[0].endedAt < cutoff) audioChunksRef.current.shift();
    });
    setAudioReady(true);
    return () => {
      unsubscribe();
      setAudioReady(false);
    };
  }, [captureStream, enabled, subscribePcm]);

  /** A take ended: keep it if it covered the whole song, to be confirmed. */
  const finishTake = useCallback((take: TakeRecorder, endPositionMs: number | null) => {
    takeRef.current = null;
    setRecording(null);
    if (!take.isComplete(endPositionMs)) {
      setTakeNote(`Not kept: “${take.song.title}” wasn’t heard start to finish`);
      return;
    }
    const finished = take.finish(makeId(), endPositionMs);
    setTakeNote(null);
    change((store) => store.put(finished), SONG_STORE)
      .then(() => setTakes((current) => [finished, ...current]))
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  /**
   * Follow the song: start a take when one begins, end it when it changes or
   * restarts, and spoil it if the listener jumps within it (a pause is fine).
   */
  const followSong = useCallback((at: number) => {
    const current = songRef.current;
    const known = Boolean(current && current.title && current.duration && current.artists);
    const identity = current && known ? current.id || `${current.title}|${current.artists}` : "";
    const positionMs = songInfo(at).songPositionMs;
    const last = takeTrackRef.current;
    const take = takeRef.current;
    const changed = identity !== last.identity;
    const jumped =
      !changed && positionMs !== null && last.positionMs !== null && Math.abs(positionMs - last.positionMs) > 5000;
    const restarted = jumped && positionMs !== null && positionMs <= TAKE_START_SLACK_MS;
    if (take) {
      if (changed || restarted) finishTake(take, last.positionMs);
      else if (jumped) take.broken = true;
    }
    takeTrackRef.current = { identity, positionMs };
    if (!takeRef.current && identity && current?.is_playing) {
      const fromStart = positionMs !== null ? positionMs <= TAKE_START_SLACK_MS : changed;
      if (fromStart) {
        const meta: SongTakeSong = {
          title: current.title,
          artists: current.artists,
          ...(current.album ? { album: current.album } : {}),
          ...(current.id ? { id: current.id } : {}),
          ...(current.duration ? { durationS: current.duration } : {}),
        };
        takeRef.current = new TakeRecorder(at, meta, positionMs);
      }
    }
  }, [finishTake]);

  const observe = useCallback((observation: FunLabObservation) => {
    if (!enabled) return;
    followSong(observation.at);
    const take = takeRef.current;
    if (take) {
      take.addFrame(observation.at, observation.bands, observation.moment?.reason ?? null);
      if (observation.at - recordingShownAtRef.current > 500) {
        recordingShownAtRef.current = observation.at;
        setRecording({ title: take.song.title, elapsedMs: take.elapsedMs, marks: take.marks.length });
      }
    }
    framesRef.current.push({
      at: observation.at,
      bands: observation.bands,
      tempoBpm: observation.tempoBpm,
      telemetry: { ...observation.telemetry },
      moment: observation.moment ? { ...observation.moment } : null,
    });
    const cutoff = observation.at - RETENTION_MS;
    while (framesRef.current.length && framesRef.current[0].at < cutoff) framesRef.current.shift();
    if (observation.moment) {
      setRecentTriggers((current) => [
        { id: makeId(), at: observation.at, moment: { ...observation.moment! }, rated: null },
        ...current,
      ].slice(0, 4));
    }
  }, [enabled]);

  const finalize = useCallback(async (pending: PendingExample) => {
    const from = pending.markerAt - PRE_ROLL_MS;
    const to = pending.markerAt + POST_ROLL_MS;
    const raw = concatenateAudio(audioChunksRef.current, from, to);
    const downsampled = resample(raw.samples, raw.sampleRate, EXPORT_SAMPLE_RATE);
    const audio = downsampled.length ? encodeWav(downsampled, EXPORT_SAMPLE_RATE) : null;
    // A song may have been playing for less than the full lead-up.
    const firstAt = framesRef.current.find((frame) => frame.at >= from)?.at ?? pending.markerAt;
    const clipStart = Math.max(from, firstAt);
    // At most 60 frames a second (fast displays analyse at 120), to keep exports small.
    let lastKept = -Infinity;
    const frames = framesRef.current
      .filter((frame) => {
        if (frame.at < clipStart || frame.at > to || frame.at - lastKept < 15) return false;
        lastKept = frame.at;
        return true;
      })
      .map((frame) => ({
        offsetMs: Math.round(frame.at - clipStart),
        bands: frame.bands.map((value) => Math.round(value * 100) / 100),
        tempoBpm: frame.tempoBpm,
        telemetry: frame.telemetry,
        moment: frame.moment,
      }));
    const example: FunLabExample = {
      id: pending.id,
      createdAt: new Date(Date.now() - (performance.now() - pending.markerAt)).toISOString(),
      source: pending.source,
      gif: pending.gif,
      ...(pending.rating ? { rating: pending.rating } : {}),
      detected: pending.detected,
      song: pending.song,
      markerOffsetMs: Math.round(pending.markerAt - clipStart),
      durationMs: Math.round(to - clipStart),
      songPositionMs: pending.songPositionMs,
      audio,
      audioSampleRate: audio ? EXPORT_SAMPLE_RATE : 0,
      frames,
    };
    try {
      await change((store) => store.put(example));
      setExamples((current) => [example, ...current]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      pendingRef.current.delete(pending.id);
      setPendingCount(pendingRef.current.size);
    }
  }, []);

  const queue = useCallback((pending: PendingExample) => {
    if (!enabled) return;
    const timer = window.setTimeout(() => void finalize(pending), Math.max(0, pending.markerAt + POST_ROLL_MS - performance.now()));
    pendingRef.current.set(pending.id, timer);
    setPendingCount(pendingRef.current.size);
  }, [enabled, finalize]);

  /** Marks that can still be taken back, newest last. */
  const markIdsRef = useRef<string[]>([]);
  const [undoable, setUndoable] = useState(0);

  /** "This moment deserves this GIF." */
  const markMoment = useCallback((gif: string) => {
    const at = performance.now();
    const id = makeId();
    takeRef.current?.mark(at, gif);
    markIdsRef.current = [...markIdsRef.current, id].slice(-20);
    setUndoable(markIdsRef.current.length);
    queue({ id, markerAt: at, source: "marked", gif, detected: null, ...songInfo(at) });
  }, [queue]);

  /** Take back the last mark: from the song being recorded and from the saved moments. */
  const undoMark = useCallback(async () => {
    const id = markIdsRef.current.pop();
    setUndoable(markIdsRef.current.length);
    if (!id) return;
    takeRef.current?.unmark();
    const timer = pendingRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingRef.current.delete(id);
      setPendingCount(pendingRef.current.size);
    } else {
      await change((store) => store.delete(id));
      setExamples((current) => current.filter((example) => example.id !== id));
    }
    const take = takeRef.current;
    if (take) setRecording((current) => (current ? { ...current, marks: take.marks.length } : current));
  }, []);

  /** Judge a moment VizJam picked itself. */
  const rateTrigger = useCallback((trigger: FunLabTrigger, rating: FunLabRating) => {
    setRecentTriggers((current) => current.map((item) => item.id === trigger.id ? { ...item, rated: rating } : item));
    takeRef.current?.rate(trigger.at, rating, trigger.moment.reason);
    queue({ id: makeId(), markerAt: trigger.at, source: "rated", gif: null, rating, detected: trigger.moment, ...songInfo(trigger.at) });
  }, [queue]);

  const deleteExample = useCallback(async (id: string) => {
    await change((store) => store.delete(id));
    setExamples((current) => current.filter((example) => example.id !== id));
  }, []);

  const clearExamples = useCallback(async () => {
    await change((store) => store.clear());
    setExamples([]);
  }, []);

  const exportExamples = useCallback(async () => {
    const portable = await Promise.all(examples.map(async ({ audio, ...example }) => ({
      ...example,
      audio: await blobToBase64(audio),
    })));
    const payload = {
      schema: "vizjam-fun-mode-training/v2",
      generatedAt: new Date().toISOString(),
      clipWindowMs: { before: PRE_ROLL_MS, after: POST_ROLL_MS },
      examples: portable,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `vizjam-training-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [examples]);

  /** "Yes, I marked every moment in that song" (or throw the take away). */
  const confirmTake = useCallback(async (id: string, allMarked: boolean) => {
    if (!allMarked) {
      await change((store) => store.delete(id), SONG_STORE);
      setTakes((current) => current.filter((take) => take.id !== id));
      return;
    }
    const take = takes.find((item) => item.id === id);
    if (!take) return;
    const confirmed = { ...take, confirmed: true };
    await change((store) => store.put(confirmed), SONG_STORE);
    setTakes((current) => current.map((item) => (item.id === id ? confirmed : item)));
  }, [takes]);

  const deleteTake = useCallback(async (id: string) => {
    await change((store) => store.delete(id), SONG_STORE);
    setTakes((current) => current.filter((take) => take.id !== id));
  }, []);

  /** Each confirmed song not yet exported, as its own file. */
  const exportTakes = useCallback(async () => {
    const ready = takes.filter((take) => take.confirmed && !take.exportedAt);
    for (const take of ready) {
      const url = URL.createObjectURL(new Blob([await takeToJson(take)], { type: "application/json" }));
      const slug = take.song.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "song";
      const link = document.createElement("a");
      link.href = url;
      link.download = `vizjam-song-${take.createdAt.slice(0, 19).replace(/[:T]/g, "-")}-${slug}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      const exported = { ...take, exportedAt: new Date().toISOString() };
      await change((store) => store.put(exported), SONG_STORE);
      setTakes((current) => current.map((item) => (item.id === take.id ? exported : item)));
      await new Promise((resolve) => window.setTimeout(resolve, 400));
    }
  }, [takes]);

  useEffect(() => () => {
    for (const timer of pendingRef.current.values()) window.clearTimeout(timer);
    pendingRef.current.clear();
  }, []);

  return {
    examples,
    recentTriggers,
    pendingCount,
    audioReady,
    error,
    observe,
    markMoment,
    rateTrigger,
    deleteExample,
    clearExamples,
    exportExamples,
    replayExample: replayFunLabExample,
    takes,
    recording,
    undoable,
    undoMark,
    takeNote,
    confirmTake,
    deleteTake,
    exportTakes,
  };
}

export type FunModeLabController = ReturnType<typeof useFunModeLab>;
