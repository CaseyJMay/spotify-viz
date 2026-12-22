// Live video for TVs: draws the full-screen scene in a hidden window, which the
// main page captures and sends to the TV with the music (native/cast.ts).
"use strict";

const { randomUUID } = require("node:crypto");
const { BrowserWindow, screen } = require("electron");

const WIDTH = 1920;
const HEIGHT = 1080;
const LINGER_MS = 15 * 1000; // a TV that drops off Wi-Fi often comes straight back
const MAX_SESSIONS = 3;
const KEYS = { ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down" };

/**
 * @param {() => Electron.BrowserWindow | null} options.getPage  the main window
 * @param {() => string | null} options.getSceneUrl  where the scene is served
 * @param {() => boolean} options.soundOn
 * @param {(playing: boolean) => void} options.onPlaying  a TV started or stopped playing
 */
function createCast({ getPage, getSceneUrl, soundOn, onPlaying = () => {}, log = () => {} }) {
  let scene = null; // {window, ready}
  let closing = null;
  const waiting = new Map(); // id -> {resolve, reject}
  const sessions = new Map(); // id -> connection state

  const tell = (request) => {
    const page = getPage();
    if (page && !page.isDestroyed()) page.webContents.send("cast:request", request);
  };
  const playing = () => [...sessions.values()].includes("connected");

  function openScene() {
    clearTimeout(closing);
    if (scene && !scene.window.isDestroyed()) return scene.ready;
    const url = getSceneUrl();
    if (!url) return Promise.reject(new Error("the screen server is off"));
    // Exactly 1920x1080 real pixels, whatever this display's scaling.
    const density = screen.getPrimaryDisplay().scaleFactor || 1;
    const window = new BrowserWindow({
      show: false,
      frame: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      useContentSize: true,
      width: Math.round(WIDTH / density),
      height: Math.round(HEIGHT / density),
      backgroundColor: "#07060b",
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        partition: "vizjam-scene", // its own zoom level and storage
        zoomFactor: 1 / density,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const opened = { window, ready: null };
    opened.ready = window.loadURL(url).then(() => {
      window.webContents.setZoomFactor(1 / density);
      return window;
    });
    opened.ready.catch(() => closeScene());
    window.on("closed", () => {
      if (scene === opened) scene = null;
    });
    scene = opened;
    log("[cast] drawing for the TV");
    return opened.ready;
  }

  function closeScene() {
    const old = scene;
    scene = null;
    if (old && !old.window.isDestroyed()) old.window.destroy();
  }

  function setState(id, state) {
    const before = playing();
    if (["closed", "failed"].includes(state)) sessions.delete(id);
    else if (sessions.has(id)) sessions.set(id, state);
    if (playing() !== before) onPlaying(playing());
  }

  return {
    async offer() {
      if (sessions.size >= MAX_SESSIONS) {
        // Make room by dropping the oldest that isn't playing, else refuse.
        const stale = [...sessions].find(([, state]) => state !== "connected")?.[0];
        if (!stale) throw new Error("too many screens");
        tell({ type: "end", id: stale });
        setState(stale, "closed");
      }
      const window = await openScene();
      const page = getPage();
      if (!page || page.isDestroyed()) throw new Error("no page");
      const id = randomUUID();
      sessions.set(id, "new");
      const sdp = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no answer from the page")), 8000);
        waiting.set(id, (value) => {
          clearTimeout(timer);
          if (value) resolve(value);
          else reject(new Error("the page couldn't start the video"));
        });
        tell({ type: "offer", id, source: window.webContents.getMediaSourceId(page.webContents), sound: soundOn() });
      }).catch((err) => {
        setState(id, "closed");
        throw err;
      }).finally(() => waiting.delete(id));
      return { id, sdp };
    },
    answer(id, sdp) {
      if (!sessions.has(id)) return false;
      tell({ type: "answer", id, sdp });
      return true;
    },
    // From the page:
    offered(id, sdp) {
      waiting.get(id)?.(sdp);
    },
    state(id, state) {
      log(`[cast] ${state}`);
      setState(id, state);
    },
    key(name) {
      if (!KEYS[name] || !scene || scene.window.isDestroyed()) return;
      for (const type of ["keyDown", "keyUp"]) scene.window.webContents.sendInputEvent({ type, keyCode: KEYS[name] });
    },
    // From the app:
    setSound(on) {
      tell({ type: "sound", on });
    },
    watching(count) {
      clearTimeout(closing);
      if (count > 0) return;
      closing = setTimeout(() => this.stop(), LINGER_MS);
      // The TV stopped watching, so give the sound back without waiting.
      if (playing()) onPlaying(false);
    },
    stop() {
      clearTimeout(closing);
      for (const id of [...sessions.keys()]) {
        tell({ type: "end", id });
        setState(id, "closed");
      }
      closeScene();
    },
    get playing() {
      return playing();
    },
  };
}

module.exports = { createCast };
