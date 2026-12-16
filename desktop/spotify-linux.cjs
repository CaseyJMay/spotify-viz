// Reads the Spotify desktop app on Linux through MPRIS, the standard D-Bus
// interface Linux media players expose. No API key, no login.
//
// Returns the same shape as the macOS reader (spotify.cjs):
//   { state: "playing" | "paused" | "stopped" | "not-running",
//     id, title, artist, album, artworkUrl, position (s), duration (s), error? }
//
// Spotify for Linux always reports Position as 0, so the position is counted
// locally from when each track starts. When VizJam first sees a track that is
// already part-way through, the position is left out (the page then hides the
// progress line) until the next track starts.
const dbus = require("dbus-next");
const fs = require("node:fs");

const { Message } = dbus;
const MPRIS_PATH = "/org/mpris/MediaPlayer2";
const PLAYER = "org.mpris.MediaPlayer2.Player";
const CALL_TIMEOUT_MS = 1500;
// Spotify, plus the open-source Spotify players that speak MPRIS.
const PLAYER_NAMES = [/^org\.mpris\.MediaPlayer2\.spotify(\.|$)/, /^org\.mpris\.MediaPlayer2\.spotifyd(\.|$)/, /^org\.mpris\.MediaPlayer2\.ncspot(\.|$)/];

let bus = null;

// dbus-next opens "abstract" sockets (used by dbus-launch and some older
// sessions) only through an optional native module we don't ship. Node can
// open them itself, so pass them on as plain socket paths.
function sessionAddress() {
  let address = process.env.DBUS_SESSION_BUS_ADDRESS;
  if (!address) {
    const runtime = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`;
    if (fs.existsSync(`${runtime}/bus`)) address = `unix:path=${runtime}/bus`;
  }
  if (!address) return null;
  return address
    .split(";")
    .map((part) => {
      const abstract = /^unix:(?:.*,)?abstract=([^,]+)/.exec(part);
      return abstract ? `unix:socket=\0${abstract[1]}` : part;
    })
    .join(";");
}

function getBus() {
  if (bus) return bus;
  const address = sessionAddress();
  if (!address) throw new Error("no D-Bus session");
  bus = dbus.sessionBus({ busAddress: address });
  bus.on("error", () => {
    try {
      bus?.disconnect();
    } catch {
      /* already gone */
    }
    bus = null;
  });
  return bus;
}

function withTimeout(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("D-Bus call timed out")), CALL_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function call(destination, path, iface, member, signature = "", body = []) {
  const reply = await withTimeout(
    getBus().call(new Message({ destination, path, interface: iface, member, signature, body }))
  );
  return reply.body;
}

async function findPlayer() {
  const [names] = await call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames");
  for (const pattern of PLAYER_NAMES) {
    const name = names.find((n) => pattern.test(n));
    if (name) return name;
  }
  return null;
}

const value = (variant) => (variant && typeof variant === "object" && "value" in variant ? variant.value : variant);
const num = (v) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : undefined);

// Older Spotify builds hand out open.spotify.com image links that no longer
// resolve; the same image lives on Spotify's image CDN.
function artwork(url) {
  if (!url) return undefined;
  return String(url).replace(/^https?:\/\/open\.spotify\.com\/image\//, "https://i.scdn.co/image/");
}

// "/com/spotify/track/abc" (object path form) -> "spotify:track:abc"
function trackId(raw) {
  if (!raw) return undefined;
  const m = /^\/com\/spotify\/(\w+)\/(\w+)$/.exec(String(raw));
  return m ? `spotify:${m[1]}:${m[2]}` : String(raw);
}

// Local position clock, per track.
const clock = { id: null, base: 0, at: 0, playing: false, known: false };

function positionFor(id, playing, reportedSeconds) {
  const now = Date.now();
  if (id !== clock.id) {
    // A track that changes while VizJam watches starts from 0.
    const watchedStart = clock.id !== null;
    Object.assign(clock, { id, base: 0, at: now, playing, known: watchedStart });
  } else if (playing !== clock.playing) {
    if (clock.playing) clock.base += (now - clock.at) / 1000;
    clock.at = now;
    clock.playing = playing;
  }
  // Players other than Spotify report a real position; trust it when they do.
  if (reportedSeconds > 0) {
    Object.assign(clock, { base: reportedSeconds, at: now, known: true });
  }
  if (!clock.known) return undefined;
  return clock.base + (clock.playing ? (now - clock.at) / 1000 : 0);
}

async function readTrack() {
  let name;
  try {
    name = await findPlayer();
  } catch {
    bus = null;
    return { state: "not-running" };
  }
  if (!name) {
    clock.id = null;
    return { state: "not-running" };
  }
  try {
    const [props] = await call(name, MPRIS_PATH, "org.freedesktop.DBus.Properties", "GetAll", "s", [PLAYER]);
    const status = String(value(props.PlaybackStatus) || "Stopped").toLowerCase();
    const meta = value(props.Metadata) || {};
    const title = value(meta["xesam:title"]);
    if (!title) return { state: status === "playing" ? "playing" : status === "paused" ? "paused" : "stopped" };
    const artists = value(meta["xesam:artist"]);
    const lengthUs = num(value(meta["mpris:length"]));
    const id = trackId(value(meta["mpris:trackid"])) || `${title}|${artists}`;
    const playing = status === "playing";
    const reported = (num(value(props.Position)) || 0) / 1e6;
    const duration = lengthUs ? lengthUs / 1e6 : undefined;
    let position = positionFor(id, playing, reported);
    if (position !== undefined && duration) position = Math.min(position, duration);
    return {
      state: playing ? "playing" : status === "paused" ? "paused" : "stopped",
      id,
      title: String(title),
      artist: Array.isArray(artists) ? artists.join(", ") : artists ? String(artists) : undefined,
      album: value(meta["xesam:album"]) ? String(value(meta["xesam:album"])) : undefined,
      artworkUrl: artwork(value(meta["mpris:artUrl"])),
      position,
      duration,
    };
  } catch {
    return { state: "not-running" };
  }
}

const METHODS = { playpause: "PlayPause", next: "Next", previous: "Previous" };

async function control(action) {
  const member = METHODS[action];
  if (!member) throw new Error(`Unknown action: ${action}`);
  const name = await findPlayer();
  if (!name) return;
  await call(name, MPRIS_PATH, PLAYER, member);
}

module.exports = { readTrack, control };
