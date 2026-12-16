// Windows: the current track, its artwork, and play/pause/skip, from
// Windows' media controls (System Media Transport Controls), which Spotify
// reports to. A small PowerShell helper (windows/media.ps1) does the talking;
// it stays running and answers one line of JSON per request.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const SCRIPT_NAME = path.join("windows", "media.ps1");
const REPLY_TIMEOUT_MS = 6000;

function scriptPath() {
  // Packaged: outside the app archive (PowerShell can't read inside it).
  const packaged = process.resourcesPath && path.join(process.resourcesPath, SCRIPT_NAME);
  if (packaged && fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, SCRIPT_NAME);
}

let helper = null; // { child, waiting: [] }
let unavailableUntil = 0;
let lastFatal = null;

function note(message) {
  if (message !== lastFatal) console.log(`[spotify] ${message}`);
  lastFatal = message;
}

function stopHelper() {
  if (!helper) return;
  const { child, waiting } = helper;
  helper = null;
  for (const w of waiting) w.reject(new Error("media helper stopped"));
  try {
    child.stdin.end("quit\n");
  } catch {
    /* already gone */
  }
  setTimeout(() => child.kill(), 500).unref();
}

function startHelper() {
  const child = spawn(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath()],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
  );
  const state = { child, waiting: [], ready: null };
  state.ready = new Promise((resolve, reject) => state.waiting.push({ resolve, reject }));
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let reply;
    try {
      reply = JSON.parse(line);
    } catch {
      return; // stray output
    }
    if (reply && reply.fatal) {
      note(reply.fatal);
      unavailableUntil = Date.now() + 60000;
    }
    const next = state.waiting.shift();
    if (next) next.resolve(reply);
  });
  child.stderr.on("data", (d) => note(`helper: ${String(d).trim().slice(0, 300)}`));
  child.on("error", (err) => {
    note(`can't start PowerShell: ${err.message}`);
    unavailableUntil = Date.now() + 60000;
  });
  child.on("exit", () => {
    if (helper === state) {
      helper = null;
      for (const w of state.waiting) w.reject(new Error("media helper exited"));
    }
  });
  helper = state;
  return state;
}

// Requests go one at a time, in order.
let queue = Promise.resolve();
function request(command) {
  const run = async () => {
    if (Date.now() < unavailableUntil) throw new Error("media controls unavailable");
    const h = helper || startHelper();
    const ready = await withTimeout(h.ready, 15000); // PowerShell's first start can be slow
    if (ready && ready.fatal) throw new Error(ready.fatal);
    const reply = new Promise((resolve, reject) => h.waiting.push({ resolve, reject }));
    h.child.stdin.write(`${command}\n`);
    return withTimeout(reply, REPLY_TIMEOUT_MS);
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        stopHelper(); // a stuck helper is restarted on the next request
        reject(new Error("media helper timed out"));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function readTrack() {
  let t;
  try {
    t = await request("read");
  } catch (err) {
    return { state: "not-running", ...(Date.now() < unavailableUntil ? { error: "unavailable" } : {}) };
  }
  if (!t || t.error || !t.state) return { state: "not-running" };
  if (!t.title) return { state: t.state === "stopped" ? "stopped" : t.state === "not-running" ? "not-running" : t.state };
  return {
    state: t.state === "playing" ? "playing" : t.state === "paused" ? "paused" : "stopped",
    id: `${t.title}|${t.artist ?? ""}|${t.album ?? ""}`,
    title: String(t.title),
    artist: t.artist ? String(t.artist) : undefined,
    album: t.album ? String(t.album) : undefined,
    artworkUrl: t.artworkUrl || undefined,
    position: typeof t.position === "number" ? t.position : undefined,
    duration: typeof t.duration === "number" && t.duration > 0 ? t.duration : undefined,
  };
}

async function control(action) {
  if (!["playpause", "next", "previous"].includes(action)) throw new Error(`Unknown action: ${action}`);
  await request(action);
}

process.on("exit", stopHelper);

module.exports = { readTrack, control, stopHelper };
