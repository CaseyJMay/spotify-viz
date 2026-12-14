import { useCallback, useEffect, useRef, useState } from "react";
import {
  createFunDirectorState,
  updateFunDirector,
  type FunDirectorTelemetry,
  type FunMoment,
} from "../funMode/director";
import type { FunLabObservation } from "../funMode/labTypes";
import type { Bands, Song } from "../types";
import type { PcmCaptureListener } from "./useAudioCapture";

export type FunLabExpectedKind = "bass" | "groove" | "fast" | "cute" | "none";
export type FunLabRating = "correct" | "wrong" | "early" | "late" | "weak";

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
  source: "expected" | "rated-trigger";
  expected: FunLabExpectedKind;
  rating?: FunLabRating;
  detected: FunMoment | null;
  song: Pick<Song, "title" | "artists"> | null;
  markerOffsetMs: number;
  durationMs: number;
  audio: Blob | null;
  audioSampleRate: number;
  frames: FunLabFrame[];
}

export interface FunLabTrigger {
  id: string;
  at: number;
  moment: FunMoment;
  rated: boolean;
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
  expected: FunLabExpectedKind;
  rating?: FunLabRating;
  detected: FunMoment | null;
  song: Pick<Song, "title" | "artists"> | null;
}

const DB_NAME = "vizjam-fun-mode-lab";
const DB_VERSION = 1;
const STORE_NAME = "examples";
const PRE_ROLL_MS = 5000;
const POST_ROLL_MS = 5000;
const RETENTION_MS = 30000;
const EXPORT_SAMPLE_RATE = 16000;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the lab database."));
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
      reject(request.error ?? new Error("Could not read lab examples."));
    };
  });
}

async function writeExample(example: FunLabExample): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(example);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the lab example."));
  });
  database.close();
}

async function removeExample(id: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not delete the lab example."));
  });
  database.close();
}

async function removeAllExamples(): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not clear lab examples."));
  });
  database.close();
}

function makeId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function bandArray(bands: Bands): number[] {
  return Array.from({ length: 25 }, (_, index) => bands[`bucket${index + 1}`] ?? 0);
}

function bandsFromArray(values: number[]): Bands {
  return Object.fromEntries(values.map((value, index) => [`bucket${index + 1}`, value]));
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
  const state = createFunDirectorState(-60000);
  state.lastMomentAt = -60000;
  state.lastBassAt = -60000;
  state.lastDanceAt = -60000;
  state.lastCuteAt = -60000;
  const moments: FunLabReplayResult["moments"] = [];
  for (const frame of example.frames) {
    const moment = updateFunDirector(state, bandsFromArray(frame.bands), frame.offsetMs);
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

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      setExamples(await readExamples());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !captureStream?.getAudioTracks().length) {
      setAudioReady(false);
      return;
    }
    audioChunksRef.current = [];
    const unsubscribe = subscribePcm((chunk) => {
      const startedAt = chunk.endedAt - (chunk.samples.length / chunk.sampleRate) * 1000;
      audioChunksRef.current.push({
        startedAt,
        endedAt: chunk.endedAt,
        samples: chunk.samples,
        sampleRate: chunk.sampleRate,
      });
      const cutoff = chunk.endedAt - RETENTION_MS;
      audioChunksRef.current = audioChunksRef.current.filter((audioChunk) => audioChunk.endedAt >= cutoff);
    });
    setAudioReady(true);
    return () => {
      unsubscribe();
      setAudioReady(false);
    };
  }, [captureStream, enabled, subscribePcm]);

  const observe = useCallback((observation: FunLabObservation) => {
    if (!enabled) return;
    framesRef.current.push({
      at: observation.at,
      bands: bandArray(observation.bands),
      tempoBpm: observation.tempoBpm,
      telemetry: { ...observation.telemetry },
      moment: observation.moment ? { ...observation.moment } : null,
    });
    const cutoff = observation.at - RETENTION_MS;
    framesRef.current = framesRef.current.filter((frame) => frame.at >= cutoff);
    if (observation.moment) {
      setRecentTriggers((current) => [
        { id: makeId(), at: observation.at, moment: { ...observation.moment! }, rated: false },
        ...current,
      ].slice(0, 8));
    }
  }, [enabled]);

  const finalize = useCallback(async (pending: PendingExample) => {
    const from = pending.markerAt - PRE_ROLL_MS;
    const to = pending.markerAt + POST_ROLL_MS;
    const raw = concatenateAudio(audioChunksRef.current, from, to);
    const downsampled = resample(raw.samples, raw.sampleRate, EXPORT_SAMPLE_RATE);
    const audio = downsampled.length ? encodeWav(downsampled, EXPORT_SAMPLE_RATE) : null;
    const frames = framesRef.current
      .filter((frame) => frame.at >= from && frame.at <= to)
      .map((frame) => ({
        offsetMs: Math.round(frame.at - from),
        bands: frame.bands,
        tempoBpm: frame.tempoBpm,
        telemetry: frame.telemetry,
        moment: frame.moment,
      }));
    const nearestDetectedFrame = frames
      .filter((frame) => frame.moment)
      .sort((a, b) => Math.abs(a.offsetMs - PRE_ROLL_MS) - Math.abs(b.offsetMs - PRE_ROLL_MS))[0];
    const observedAtMarker = nearestDetectedFrame && Math.abs(nearestDetectedFrame.offsetMs - PRE_ROLL_MS) <= 1000
      ? nearestDetectedFrame.moment
      : null;
    const example: FunLabExample = {
      id: pending.id,
      createdAt: new Date(Date.now() - (performance.now() - pending.markerAt)).toISOString(),
      source: pending.source,
      expected: pending.expected,
      ...(pending.rating ? { rating: pending.rating } : {}),
      detected: pending.detected ?? observedAtMarker,
      song: pending.song,
      markerOffsetMs: PRE_ROLL_MS,
      durationMs: PRE_ROLL_MS + POST_ROLL_MS,
      audio,
      audioSampleRate: audio ? EXPORT_SAMPLE_RATE : 0,
      frames,
    };
    try {
      await writeExample(example);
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
    const finalizeAt = pending.markerAt + POST_ROLL_MS;
    const timer = window.setTimeout(() => void finalize(pending), Math.max(0, finalizeAt - performance.now()));
    pendingRef.current.set(pending.id, timer);
    setPendingCount(pendingRef.current.size);
  }, [enabled, finalize]);

  const markExpected = useCallback((expected: FunLabExpectedKind) => {
    queue({
      id: makeId(),
      markerAt: performance.now(),
      source: "expected",
      expected,
      detected: null,
      song: songRef.current ? { title: songRef.current.title, artists: songRef.current.artists } : null,
    });
  }, [queue]);

  const rateTrigger = useCallback((trigger: FunLabTrigger, rating: FunLabRating, expected: FunLabExpectedKind) => {
    setRecentTriggers((current) => current.map((item) => item.id === trigger.id ? { ...item, rated: true } : item));
    queue({
      id: makeId(),
      markerAt: trigger.at,
      source: "rated-trigger",
      expected,
      rating,
      detected: trigger.moment,
      song: songRef.current ? { title: songRef.current.title, artists: songRef.current.artists } : null,
    });
  }, [queue]);

  const deleteExample = useCallback(async (id: string) => {
    await removeExample(id);
    setExamples((current) => current.filter((example) => example.id !== id));
  }, []);

  const clearExamples = useCallback(async () => {
    await removeAllExamples();
    setExamples([]);
  }, []);

  const exportExamples = useCallback(async () => {
    const portable = await Promise.all(examples.map(async ({ audio, ...example }) => ({
      ...example,
      audio: await blobToBase64(audio),
    })));
    const payload = {
      schema: "vizjam-fun-mode-lab/v1",
      generatedAt: new Date().toISOString(),
      clipWindowMs: { before: PRE_ROLL_MS, after: POST_ROLL_MS },
      examples: portable,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `vizjam-fun-lab-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [examples]);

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
    markExpected,
    rateTrigger,
    deleteExample,
    clearExamples,
    exportExamples,
    replayExample: replayFunLabExample,
  };
}

export type FunModeLabController = ReturnType<typeof useFunModeLab>;

