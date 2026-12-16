// Runs inside DeskThing on the computer. Connects to the VizJam desktop app's
// local link, relays the song and the live beat data to the Car Thing, and
// sends the Car Thing's controls back to VizJam.
//
// It also registers as a DeskThing audio source, so DeskThing's own music
// screens and the dial work without a Spotify login.
import { DeskThing } from "@deskthing/server";
import { AUDIO_REQUESTS, DESKTHING_EVENTS, SongAbilities, SongEvent, type SongData11 } from "@deskthing/types";
import http from "node:http";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LINK_HOST = "127.0.0.1";
const LINK_PORT = 47615;
const APP_ID = "vizjam";
const imagesDir = join(__dirname, "../images");
const KEEP_IMAGES = 6;

interface Track {
  state: "playing" | "paused" | "stopped" | "not-running";
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  position?: number;
  duration?: number;
  error?: string;
}

/** What the Car Thing screen needs about the song. */
export interface LinkTrack extends Track {
  art: string | null;
  volume: number | null;
  receivedAt: number;
}

let track: Track = { state: "not-running" };
let volume: number | null = null;
let volumeSupported = false;
let connected = false;
let art: string | null = null;
let artFor = "";
let stopped = true;
let request: http.ClientRequest | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let retryMs = 1000;

// ---------------------------------------------------------------- link

function scheduleRetry() {
  if (stopped || retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    connect();
  }, retryMs);
  retryMs = Math.min(retryMs * 2, 8000);
}

function setConnected(on: boolean) {
  if (connected === on) return;
  connected = on;
  if (!on) track = { state: "not-running" };
  DeskThing.send({ type: "link", payload: { connected: on } });
  pushTrack();
}

function connect() {
  if (stopped) return;
  request?.destroy();
  const req = http.get(
    { host: LINK_HOST, port: LINK_PORT, path: "/v1/stream", headers: { Accept: "text/event-stream" } },
    (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        scheduleRetry();
        return;
      }
      retryMs = 1000;
      setConnected(true);
      res.setEncoding("utf8");
      let buffer = "";
      res.on("data", (chunk: string) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          handleEvent(block);
        }
      });
      const lost = () => {
        setConnected(false);
        scheduleRetry();
      };
      res.on("end", lost);
      res.on("error", lost);
    },
  );
  req.on("error", () => {
    setConnected(false);
    scheduleRetry();
  });
  request = req;
}

function handleEvent(block: string) {
  let event = "message";
  let data = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event: ")) event = line.slice(7);
    else if (line.startsWith("data: ")) data += line.slice(6);
  }
  if (!data) return;
  let payload: any;
  try {
    payload = JSON.parse(data);
  } catch {
    return;
  }
  switch (event) {
    case "frame":
      DeskThing.send({ type: "frame", payload });
      break;
    case "hello":
      volumeSupported = Boolean(payload.volume);
      break;
    case "volume":
      volume = typeof payload.volume === "number" ? payload.volume : volume;
      pushTrack();
      break;
    case "track":
      track = payload as Track;
      void updateArt();
      pushTrack();
      break;
  }
}

async function command(action: string, value?: number) {
  const body = JSON.stringify(value === undefined ? { action } : { action, value });
  await new Promise<void>((resolve) => {
    const req = http.request(
      {
        host: LINK_HOST,
        port: LINK_PORT,
        path: "/v1/control",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve());
      },
    );
    req.on("error", () => resolve());
    req.end(body);
  });
}

// ---------------------------------------------------------------- artwork

// The Car Thing has no internet of its own, so artwork is saved here and
// served to it by DeskThing.
async function updateArt() {
  const url = track.artworkUrl;
  if (!url) {
    if (artFor) {
      art = null;
      artFor = "";
    }
    return;
  }
  if (url === artFor) return;
  artFor = url;
  const name = createHash("sha256").update(url).digest("hex").slice(0, 16) + ".jpg";
  const file = join(imagesDir, name);
  try {
    if (!existsSync(imagesDir)) mkdirSync(imagesDir, { recursive: true });
    if (!existsSync(file)) {
      let bytes: Buffer;
      if (url.startsWith("data:")) {
        bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
      } else if (url.startsWith("file://")) {
        bytes = readFileSync(fileURLToPath(url));
      } else {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        bytes = Buffer.from(await res.arrayBuffer());
      }
      writeFileSync(file, bytes);
      pruneImages();
    }
    if (artFor !== url) return; // the song changed while downloading
    art = `/resource/image/${APP_ID}/${name}`;
  } catch (err) {
    console.warn(`Couldn't save artwork: ${err instanceof Error ? err.message : err}`);
    art = null;
  }
  pushTrack();
}

function pruneImages() {
  try {
    const files = readdirSync(imagesDir)
      .map((f) => ({ f, t: statSync(join(imagesDir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(KEEP_IMAGES)) unlinkSync(join(imagesDir, f));
  } catch {
    // Not important.
  }
}

// ---------------------------------------------------------------- out

function pushTrack() {
  const payload: LinkTrack = { ...track, art, volume, receivedAt: Date.now() };
  DeskThing.send({ type: "track", payload });
  sendSong();
}

function sendSong() {
  if (!connected || !track.title) return;
  const abilities = [SongAbilities.PLAY, SongAbilities.PAUSE, SongAbilities.NEXT, SongAbilities.PREVIOUS];
  if (volumeSupported) abilities.push(SongAbilities.CHANGE_VOLUME);
  const song: SongData11 = {
    version: 2,
    source: "vizjam",
    track_name: track.title,
    album: track.album ?? null,
    artist: track.artist ?? null,
    playlist: null,
    playlist_id: null,
    shuffle_state: null,
    repeat_state: "off",
    is_playing: track.state === "playing",
    abilities,
    track_duration: track.duration !== undefined ? Math.round(track.duration * 1000) : null,
    track_progress: track.position !== undefined ? Math.round(track.position * 1000) : null,
    volume: volume ?? 50,
    thumbnail: art,
    device: "VizJam",
    device_id: "vizjam",
    id: track.id ?? null,
    can_change_volume: volumeSupported,
    can_skip: true,
  };
  DeskThing.sendSong(song);
}

// ---------------------------------------------------------------- in

// From the Car Thing screen.
DeskThing.on("control" as any, async (data: any) => {
  const { action, value } = (data?.payload ?? {}) as { action?: string; value?: number };
  if (!action) return;
  if (action === "volume" && typeof value === "number") {
    volume = Math.max(0, Math.min(100, Math.round(value)));
    pushTrack();
  }
  await command(action, value);
});

DeskThing.on("hello" as any, () => {
  DeskThing.send({ type: "link", payload: { connected } });
  pushTrack();
});

// From DeskThing as an audio source (its music screens, the dial elsewhere).
DeskThing.on(SongEvent.GET, () => sendSong());
DeskThing.on(SongEvent.SET, async (data) => {
  switch (data.request) {
    case AUDIO_REQUESTS.PLAY:
      return command("play");
    case AUDIO_REQUESTS.PAUSE:
    case AUDIO_REQUESTS.STOP:
      return command("pause");
    case AUDIO_REQUESTS.NEXT:
      return command("next");
    case AUDIO_REQUESTS.PREVIOUS:
      return command("previous");
    case AUDIO_REQUESTS.VOLUME:
      if (typeof data.payload === "number") {
        volume = Math.max(0, Math.min(100, Math.round(data.payload)));
        pushTrack();
        return command("volume", volume);
      }
  }
});

DeskThing.on(DESKTHING_EVENTS.START, () => {
  stopped = false;
  connect();
});

DeskThing.on(DESKTHING_EVENTS.STOP, () => {
  stopped = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  request?.destroy();
  request = null;
  connected = false;
});
