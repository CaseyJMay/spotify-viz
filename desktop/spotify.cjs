// Reads the current track from the Spotify desktop app and sends playback
// commands, using Spotify's built-in AppleScript support. macOS asks the user
// once ("VizJam wants access to control Spotify").
//
// On Linux the same API comes from spotify-linux.cjs, which uses MPRIS; on
// Windows from spotify-windows.cjs, which uses Windows' media controls.
if (process.platform === "linux") {
  module.exports = require("./spotify-linux.cjs");
  return;
}
if (process.platform === "win32") {
  module.exports = require("./spotify-windows.cjs");
  return;
}
const { execFile } = require("node:child_process");

const SEP = "\u001f";

// `application "Spotify" is running` checks without launching Spotify.
const READ_SCRIPT = `
if application "Spotify" is running then
  tell application "Spotify"
    set s to player state as string
    if s is "stopped" then return "stopped"
    set t to current track
    set d to character id 31
    return s & d & (id of t) & d & (name of t) & d & (artist of t) & d & (album of t) & d & (artwork url of t) & d & (player position as string) & d & ((duration of t) as string)
  end tell
else
  return "not-running"
end if`;

const COMMANDS = {
  playpause: "playpause",
  next: "next track",
  previous: "previous track",
};

function osascript(script) {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script], { timeout: 4000 }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || "");
        reject(err);
      } else {
        resolve(String(stdout).replace(/\n$/, ""));
      }
    });
  });
}

// AppleScript formats reals with the user's locale, so accept "12,5" too.
const num = (s) => {
  const n = parseFloat(String(s).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
};

async function readTrack() {
  try {
    const out = await osascript(READ_SCRIPT);
    if (out === "not-running" || out === "stopped") return { state: out };
    const [state, id, title, artist, album, artworkUrl, position, durationMs] = out.split(SEP);
    const duration = num(durationMs);
    return {
      state: state === "playing" ? "playing" : "paused",
      id,
      title,
      artist,
      album,
      artworkUrl,
      position: num(position),
      duration: duration !== undefined ? duration / 1000 : undefined,
    };
  } catch (err) {
    // -1743: the user hasn't allowed (or has denied) controlling Spotify.
    const notAuthorized = /-1743|Not authori[sz]ed/i.test(err.stderr || err.message);
    return { state: "not-running", error: notAuthorized ? "not-authorized" : "unavailable" };
  }
}

async function control(action) {
  const command = COMMANDS[action];
  if (!command) throw new Error(`Unknown control: ${action}`);
  await osascript(`tell application "Spotify" to ${command}`);
}

module.exports = { readTrack, control };
