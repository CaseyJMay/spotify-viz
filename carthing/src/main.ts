// VizJam on the Car Thing. Song info and beat data come from the VizJam
// desktop app through DeskThing; the dial, its button and the touch screen
// control playback and volume.
//
//   Dial          volume
//   Dial press    play / pause (hold: next track)
//   Tap cover     switch between now playing and the full visualizer
//   Tap elsewhere (full visualizer) next look: Veil or Orbit
//
// Open with ?demo in a desktop browser to preview without a Car Thing.
import "./style.css";
import { DeskThing } from "@deskthing/client";
import { DEFAULT_PALETTE, css, extractPalette, type Palette } from "./palette";
import { FLAG, LAYOUTS, Scene, type Frame } from "./scene";
import { LOOKS, LOOK_NAMES, type LookId } from "./looks";

interface Track {
  state: "playing" | "paused" | "stopped" | "not-running";
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  position?: number;
  duration?: number;
  art: string | null;
  volume: number | null;
}

const $ = (id: string) => document.getElementById(id)!;
const root = document.documentElement;
const scene = new Scene($("scene") as HTMLCanvasElement);
const demo = /[?&]demo\b/.test(location.search);

let track: Track = { state: "not-running", art: null, volume: null };
let trackAt = performance.now();
let connected = demo;
let mode: "now" | "visual" = "now";
let volume = 0.5;
let songKey = "";
let artLoading = "";

const savedLook = (() => {
  try {
    return localStorage.getItem("vizjam.look") as LookId | null;
  } catch {
    return null;
  }
})();
const askedLook = (location.search.match(/[?&]look=(\w+)/) || [])[1] as LookId | undefined;
const startLook = askedLook || savedLook;
scene.look = startLook && LOOKS.indexOf(startLook) >= 0 ? startLook : "veil";

// ---------------------------------------------------------------- transport

function send(action: string, value?: number) {
  if (demo) return demoControl(action, value);
  DeskThing.send({ type: "control", payload: { action, value } } as never);
}

if (!demo) {
  DeskThing.overrideKeys(["wheel", "Enter"]);
  DeskThing.on("frame" as never, ((data: { payload: Frame }) => scene.push(data.payload)) as never);
  DeskThing.on("track" as never, ((data: { payload: Track }) => setTrack(data.payload)) as never);
  DeskThing.on("link" as never, ((data: { payload: { connected: boolean } }) => setConnected(data.payload.connected)) as never);
  DeskThing.send({ type: "hello" } as never);
}

// ---------------------------------------------------------------- state

function setConnected(on: boolean) {
  connected = on;
  render();
}

function setTrack(next: Track) {
  const before = track;
  track = next;
  trackAt = performance.now();
  if (typeof next.volume === "number" && performance.now() - lastVolumeTurn > 1500) volume = next.volume / 100;
  const key = `${next.title ?? ""}\u001f${next.artist ?? ""}\u001f${next.art ?? ""}`;
  if (key !== songKey) {
    songKey = key;
    loadArt(next.art, key);
  }
  if (before.title !== next.title) showCaption();
  render();
}

function loadArt(src: string | null, key: string) {
  artLoading = key;
  if (!src) {
    applySong(null, DEFAULT_PALETTE, key);
    return;
  }
  const img = new Image();
  img.onload = () => {
    if (artLoading !== key) return;
    let palette = DEFAULT_PALETTE;
    try {
      palette = extractPalette(img);
    } catch {
      // Keep the default colours.
    }
    applySong(img, palette, key);
  };
  img.onerror = () => artLoading === key && applySong(null, DEFAULT_PALETTE, key);
  img.src = demo ? src : DeskThing.formatImageUrl(src);
}

function applySong(img: HTMLImageElement | null, palette: Palette, key: string) {
  if (key !== artLoading) return;
  scene.setSong(img, palette, key);
  root.style.setProperty("--accent", css(palette.light));
}

// ---------------------------------------------------------------- view

const fmt = (s: number) => {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function render() {
  const body = document.body;
  const offline = !connected;
  const idle = !offline && (track.state === "not-running" || track.state === "stopped" || !track.title);
  body.classList.toggle("is-offline", offline);
  body.classList.toggle("is-idle", idle);
  body.classList.toggle("is-playing", track.state === "playing");
  body.classList.toggle("is-visual", mode === "visual" && !offline);
  $("notice").hidden = !offline;
  scene.setMode(offline ? "now" : mode);
  scene.setPlaying(track.state === "playing");
  scene.setPresence(offline ? 0.35 : idle ? 0.55 : 1);

  const title = $("title");
  if (idle) {
    title.textContent = track.state === "not-running" ? "Spotify isn't open" : "Nothing playing";
    $("artist").textContent = "Play something on your computer.";
  } else {
    title.textContent = track.title ?? "";
    $("artist").textContent = track.artist ?? "";
  }
  title.classList.toggle("is-long", (title.textContent || "").length > 28);
  const caption = $("caption");
  caption.innerHTML = "";
  if (!idle) {
    const em = document.createElement("em");
    em.textContent = track.title ?? "";
    caption.appendChild(em);
    caption.appendChild(document.createTextNode(track.artist ?? ""));
  }
}

let captionTimer = 0;
function showCaption() {
  const caption = $("caption");
  caption.classList.add("is-shown");
  window.clearTimeout(captionTimer);
  captionTimer = window.setTimeout(() => caption.classList.remove("is-shown"), 5000);
}

function updateProgress() {
  const duration = track.duration ?? 0;
  let position = track.position ?? 0;
  if (track.state === "playing") position += (performance.now() - trackAt) / 1000;
  if (duration > 0) position = Math.min(position, duration);
  ($("fill") as HTMLElement).style.transform = `scaleX(${duration > 0 ? position / duration : 0})`;
  $("elapsed").textContent = fmt(position);
  $("remaining").textContent = duration > 0 ? `-${fmt(duration - position)}` : "";
}

// ---------------------------------------------------------------- input

$("play").addEventListener("click", () => togglePlay());
$("prev").addEventListener("click", () => send("previous"));
$("next").addEventListener("click", () => send("next"));
$("scene").addEventListener("click", (event) => {
  if (!connected) return;
  // The cover switches views; elsewhere in the full visualizer, the next look.
  const e = event as MouseEvent;
  const at = LAYOUTS[mode];
  const near = Math.hypot(e.clientX - at.x, e.clientY - at.y) < at.r + 60;
  if (near) {
    mode = mode === "now" ? "visual" : "now";
    if (mode === "visual") showCaption();
    render();
  } else if (mode === "visual") {
    nextLook();
  }
});

function nextLook() {
  const i = LOOKS.indexOf(scene.look);
  scene.look = LOOKS[(i + 1) % LOOKS.length];
  try {
    localStorage.setItem("vizjam.look", scene.look);
  } catch {
    // Storage may be unavailable; the look just won't be remembered.
  }
  const name = $("look");
  name.textContent = LOOK_NAMES[scene.look];
  name.classList.remove("is-shown");
  void name.offsetWidth;
  name.classList.add("is-shown");
}

function togglePlay() {
  const playing = track.state === "playing";
  track = { ...track, state: playing ? "paused" : "playing" };
  trackAt = performance.now();
  render();
  send(playing ? "pause" : "play");
}

// The dial: about 3% per detent, sent at most every 80 ms.
let lastVolumeTurn = 0;
let volumeTimer = 0;
window.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const up = event.deltaY < 0 || event.deltaX > 0;
    volume = Math.max(0, Math.min(1, volume + (up ? 0.03 : -0.03)));
    lastVolumeTurn = performance.now();
    scene.showVolume(volume);
    if (!volumeTimer) {
      volumeTimer = window.setTimeout(() => {
        volumeTimer = 0;
        send("volume", Math.round(volume * 100));
      }, 80);
    }
  },
  { passive: false },
);

// Dial press: tap to play or pause, hold for the next track.
let pressTimer = 0;
let held = false;
window.addEventListener("keydown", (event) => {
  if (event.code !== "Enter" || event.repeat) return;
  held = false;
  pressTimer = window.setTimeout(() => {
    held = true;
    send("next");
  }, 550);
});
window.addEventListener("keyup", (event) => {
  if (event.code !== "Enter") return;
  window.clearTimeout(pressTimer);
  if (!held) togglePlay();
});

// ---------------------------------------------------------------- loop

function loop() {
  scene.draw();
  updateProgress();
  requestAnimationFrame(loop);
}
render();
requestAnimationFrame(loop);

// ---------------------------------------------------------------- demo

function demoControl(action: string, value?: number) {
  if (action === "volume" && value !== undefined) volume = value / 100;
  if (action === "play" || action === "pause") track = { ...track, state: action === "play" ? "playing" : "paused" };
  if (action === "next") scene.rave();
  render();
}

if (demo) {
  setTrack({
    state: "playing",
    title: "Golden Hour Drive",
    artist: "Nova Lane",
    album: "Afterglow",
    position: 48,
    duration: 214,
    art: "./demo-cover.jpg",
    volume: 52,
  });
  const bpm = 124;
  const beatMs = 60000 / bpm;
  let lastBeat = 0;
  let beats = 0;
  setInterval(() => {
    const now = performance.now();
    if (track.state !== "playing") return;
    let f = 0;
    if (now - lastBeat >= beatMs) {
      lastBeat = now;
      beats++;
      f |= FLAG.beat | FLAG.hit | FLAG.ring;
      if (beats % 4 === 1) f |= FLAG.downbeat | FLAG.ringDown;
      if (beats % 64 === 16) f |= FLAG.climax;
    }
    const phase = (now - lastBeat) / beatMs;
    const kick = Math.exp(-phase * 5);
    const s = Array.from({ length: 25 }, (_, i) => {
      const bass = i < 6 ? kick * (1 - i / 8) : 0;
      const body = 0.35 + 0.25 * Math.sin(now / 300 + i * 0.7) * Math.sin(now / 1700 + i);
      return Math.round(Math.max(0, Math.min(1, bass * 0.9 + body * (1 - i / 40) + Math.random() * 0.08)) * 100);
    });
    scene.push({ s, br: kick, lo: 0.5, e: 0.6, f, rl: 0.7, pl: 0.8, ph: phase, bp: 0, bpm, lk: 1, si: 0 });
  }, 33);
}
