// Whole-song training takes. While training is on, each song heard from its
// start to its end is recorded in full: the audio (16 kHz mono) and the
// engine's input bands about 60 times a second, plus every moment the person
// marked, every moment VizJam fired and how they rated it. Once they confirm
// they marked every moment, everything they didn't mark counts as "shouldn't
// fire", which is what the detector needs to learn to stay quiet.

export type TakeRating = "good" | "early" | "late" | "false";

export interface SongTakeSong {
  title: string;
  artists: string;
  album?: string;
  /** Spotify's id for the track, when known. */
  id?: string;
  /** Track length in seconds, when known. */
  durationS?: number;
}

export interface SongTake {
  id: string;
  createdAt: string;
  song: SongTakeSong;
  /** Where in the song the recording started and ended (ms), when known. */
  startPositionMs: number | null;
  endPositionMs: number | null;
  /** Length of the recording (ms). */
  durationMs: number;
  /** Times below are ms from the start of the recording. */
  marks: Array<{ atMs: number; gif: string }>;
  ratings: Array<{ atMs: number; rating: TakeRating; reason: string }>;
  fires: Array<{ atMs: number; reason: string }>;
  /** Frame times (ms) and their 25 input bands, scaled by 1000. */
  frameTimes: Float32Array;
  bands: Uint16Array;
  /** Where the audio starts relative to the recording (ms). */
  audioOffsetMs: number;
  audio: Blob | null;
  audioSampleRate: number;
  /** null until the person says whether they marked every moment. */
  confirmed: boolean | null;
  exportedAt: string | null;
}

export const TAKE_SAMPLE_RATE = 16000;
const BAND_COUNT = 25;
/** At most ~60 frames a second (fast displays analyse at 120). */
const FRAME_SPACING_MS = 15;
/** A take must start this close to the song's beginning... */
export const TAKE_START_SLACK_MS = 4000;
/** ...and run to within this much of its end. */
export const TAKE_END_SLACK_MS = 12000;

function resampleChunk(samples: Float32Array, sourceRate: number, carry: { phase: number }): Int16Array {
  const ratio = sourceRate / TAKE_SAMPLE_RATE;
  const out: number[] = [];
  let position = carry.phase;
  while (position + ratio <= samples.length) {
    const start = Math.max(0, Math.floor(position));
    const end = Math.max(start + 1, Math.floor(position + ratio));
    let total = 0;
    for (let i = start; i < end; i += 1) total += samples[i];
    const v = Math.max(-1, Math.min(1, total / (end - start)));
    out.push(v < 0 ? v * 0x8000 : v * 0x7fff);
    position += ratio;
  }
  carry.phase = position - samples.length;
  return Int16Array.from(out);
}

function wav(chunks: Int16Array[], sampleRate: number): Blob | null {
  const length = chunks.reduce((sum, c) => sum + c.length, 0);
  if (!length) return null;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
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
  view.setUint32(40, length * 2, true);
  const samples = new Int16Array(buffer, 44, length);
  let offset = 0;
  for (const chunk of chunks) {
    samples.set(chunk, offset);
    offset += chunk.length;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** One song being recorded. */
export class TakeRecorder {
  readonly startedAt: number;
  readonly song: SongTakeSong;
  readonly startPositionMs: number | null;
  marks: SongTake["marks"] = [];
  ratings: SongTake["ratings"] = [];
  fires: SongTake["fires"] = [];
  /** Set when the listener jumped within the song: the take no longer covers it in order. */
  broken = false;
  private times: number[] = [];
  private bandValues: number[] = [];
  private lastFrameAt = -Infinity;
  private audio: Int16Array[] = [];
  private audioStartedAt: number | null = null;
  private carry = { phase: 0 };
  private lastAt: number;

  constructor(at: number, song: SongTakeSong, startPositionMs: number | null) {
    this.startedAt = at;
    this.lastAt = at;
    this.song = song;
    this.startPositionMs = startPositionMs;
  }

  addAudio(samples: Float32Array, sampleRate: number, endedAt: number): void {
    const startedAt = endedAt - (samples.length / sampleRate) * 1000;
    if (endedAt <= this.startedAt) return;
    if (this.audioStartedAt === null) this.audioStartedAt = startedAt;
    this.audio.push(resampleChunk(samples, sampleRate, this.carry));
  }

  addFrame(at: number, bands: ArrayLike<number>, fired: string | null): void {
    this.lastAt = Math.max(this.lastAt, at);
    if (fired) this.fires.push({ atMs: Math.round(at - this.startedAt), reason: fired });
    if (at - this.lastFrameAt < FRAME_SPACING_MS) return;
    this.lastFrameAt = at;
    this.times.push(at - this.startedAt);
    for (let k = 0; k < BAND_COUNT; k += 1) this.bandValues.push(Math.max(0, Math.min(65535, Math.round((bands[k] ?? 0) * 1000))));
  }

  mark(at: number, gif: string): void {
    this.marks.push({ atMs: Math.round(at - this.startedAt), gif });
  }

  /** Take back the last mark (a slip of the finger). */
  unmark(): boolean {
    return this.marks.pop() !== undefined;
  }

  rate(firedAt: number, rating: TakeRating, reason: string): void {
    if (firedAt < this.startedAt) return;
    this.ratings.push({ atMs: Math.round(firedAt - this.startedAt), rating, reason });
  }

  get elapsedMs(): number {
    return this.lastAt - this.startedAt;
  }

  finish(id: string, endPositionMs: number | null): SongTake {
    return {
      id,
      createdAt: new Date(Date.now() - (performance.now() - this.startedAt)).toISOString(),
      song: this.song,
      startPositionMs: this.startPositionMs,
      endPositionMs,
      durationMs: Math.round(this.elapsedMs),
      marks: this.marks,
      ratings: this.ratings,
      fires: this.fires,
      frameTimes: Float32Array.from(this.times),
      bands: Uint16Array.from(this.bandValues),
      audioOffsetMs: this.audioStartedAt === null ? 0 : Math.round(this.audioStartedAt - this.startedAt),
      audio: wav(this.audio, TAKE_SAMPLE_RATE),
      audioSampleRate: TAKE_SAMPLE_RATE,
      confirmed: null,
      exportedAt: null,
    };
  }

  /**
   * Did it cover the whole song? It has to have started near the beginning,
   * run (in order, without a jump) to near the end.
   */
  isComplete(endPositionMs: number | null): boolean {
    if (this.broken) return false;
    const durationMs = this.song.durationS ? this.song.durationS * 1000 : null;
    if (durationMs === null) return false;
    if (this.startPositionMs !== null && this.startPositionMs > TAKE_START_SLACK_MS) return false;
    if (endPositionMs !== null) return endPositionMs >= durationMs - TAKE_END_SLACK_MS;
    // Position unknown: judge by how long it ran.
    return this.elapsedMs >= durationMs - TAKE_END_SLACK_MS;
  }
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** A take as a portable JSON file (typed arrays and audio as base64). */
export async function takeToJson(take: SongTake): Promise<string> {
  const { audio, frameTimes, bands, ...rest } = take;
  return JSON.stringify({
    schema: "vizjam-song-take/v1",
    ...rest,
    frames: {
      count: frameTimes.length,
      bandCount: BAND_COUNT,
      bandScale: 1000,
      timesFloat32: base64(new Uint8Array(frameTimes.buffer, frameTimes.byteOffset, frameTimes.byteLength)),
      bandsUint16: base64(new Uint8Array(bands.buffer, bands.byteOffset, bands.byteLength)),
    },
    audioWav: audio ? base64(new Uint8Array(await audio.arrayBuffer())) : null,
  });
}
