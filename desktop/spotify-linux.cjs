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
const MPRIS_PREFIX = "org.mpris.MediaPlayer2.";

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

function dropBus() {
  try {
    bus?.disconnect();
  } catch {
    /* already gone */
  }
  bus = null;
}

function getBus() {
  if (bus) return bus;
  const address = sessionAddress();
  if (!address) throw new Error("no D-Bus session");
  bus = dbus.sessionBus({ busAddress: address });
  bus.on("error", (err) => {
    note(`D-Bus error: ${err?.message ?? err}`);
    dropBus();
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
  try {
    const reply = await withTimeout(
      getBus().call(new Message({ destination, path, interface: iface, member, signature, body }))
    );
    return reply.body;
  } catch (err) {
    // A bus that stopped answering (the session restarted, a stale socket)
    // is replaced on the next call. A player that doesn't know the call isn't
    // the bus's fault.
    if (/timed out|ECONNRESET|EPIPE|ENOENT|ECONNREFUSED|closed/i.test(String(err?.message ?? err))) dropBus();
    throw err;
  }
}

// Log what the reader finds, once per change, so `vizjam` run from a
// terminal shows why track info is (or isn't) appearing.
let lastNote = "";
function note(message) {
  if (message === lastNote) return;
  lastNote = message;
  console.log(`[spotify] ${message}`);
}

async function playerInfo(name) {
  const [props] = await call(name, MPRIS_PATH, "org.freedesktop.DBus.Properties", "GetAll", "s", [PLAYER]);
  let identity = "";
  try {
    const [root] = await call(name, MPRIS_PATH, "org.freedesktop.DBus.Properties", "GetAll", "s", ["org.mpris.MediaPlayer2"]);
    identity = `${value(root.Identity) ?? ""} ${value(root.DesktopEntry) ?? ""}`;
  } catch {
    /* some players only answer for the Player interface */
  }
  return { name, props, identity };
}

/** Does this player look like Spotify (the app under any packaging, or the web player)? */
function looksLikeSpotify({ name, props, identity }) {
  if (PLAYER_NAMES.some((pattern) => pattern.test(name))) return true;
  if (/spotify/i.test(identity)) return true;
  const meta = value(props.Metadata) || {};
  const hints = [meta["mpris:trackid"], meta["xesam:url"], meta["mpris:artUrl"]].map((v) => String(value(v) ?? ""));
  return hints.some((hint) => /spotify|scdn\.co/i.test(hint));
}

/**
 * The player to show. Spotify comes first, whether it's the desktop app (deb,
 * Snap or Flatpak) or the web player in a browser; failing that, whatever
 * MPRIS player is playing, since VizJam is visualizing its sound anyway.
 */
async function findPlayer() {
  const [names] = await call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames");
  const players = names.filter((n) => n.startsWith(MPRIS_PREFIX));
  if (players.length === 0) {
    note("no media players on the session bus (is Spotify open?)");
    return null;
  }
  for (const pattern of PLAYER_NAMES) {
    const name = players.find((n) => pattern.test(n));
    if (name) {
      try {
        const info = await playerInfo(name);
        note(`reading ${name}`);
        return info;
      } catch {
        /* listed but not answering yet: look at the others */
      }
    }
  }
  const infos = [];
  for (const name of players) {
    try {
      infos.push(await playerInfo(name));
    } catch {
      /* ignore players that don't answer */
    }
  }
  const playing = (info) => String(value(info.props.PlaybackStatus) || "").toLowerCase() === "playing";
  const pick =
    infos.find((i) => looksLikeSpotify(i) && playing(i)) ||
    infos.find((i) => looksLikeSpotify(i)) ||
    infos.find((i) => playing(i) && value((value(i.props.Metadata) || {})["xesam:title"]));
  note(pick ? `reading ${pick.name}${pick.identity.trim() ? ` (${pick.identity.trim()})` : ""}` : `no Spotify among: ${players.join(", ")}`);
  return pick || null;
}

const value = (variant) => (variant && typeof variant === "object" && "value" in variant ? variant.value : variant);
const num = (v) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : undefined);

// Older Spotify builds hand out open.spotify.com image links that no longer
// resolve; the same image lives on Spotify's image CDN. Browsers (the web
// player) save the artwork to a local file and pass that on: the page can't
// open local files, so it gets the image itself, as a data URL.
const artCache = { key: "", url: undefined };
function artwork(url) {
  if (!url) return undefined;
  const text = String(url);
  if (text.startsWith("file://")) {
    let path;
    try {
      path = decodeURIComponent(new URL(text).pathname);
    } catch {
      return undefined;
    }
    let dataUrl;
    let key = path;
    try {
      const stat = fs.statSync(path);
      // Browsers may reuse one file for each new cover: key on when it changed.
      key = `${path}@${stat.mtimeMs}:${stat.size}`;
      if (artCache.key === key) return artCache.url;
      if (stat.isFile() && stat.size > 0 && stat.size < 4 * 1024 * 1024) {
        const bytes = fs.readFileSync(path);
        const type =
          bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png"
          : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg"
          : bytes.slice(8, 12).toString("latin1") === "WEBP" ? "image/webp"
          : bytes.slice(0, 3).toString("latin1") === "GIF" ? "image/gif"
          : null;
        if (type) dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
      }
    } catch {
      /* gone already, or not readable */
    }
    Object.assign(artCache, { key, url: dataUrl });
    return dataUrl;
  }
  return text.replace(/^https?:\/\/open\.spotify\.com\/image\//, "https://i.scdn.co/image/");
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
  let player;
  try {
    player = await findPlayer();
  } catch (err) {
    note(`can't reach the session bus: ${err?.message ?? err}`);
    return { state: "not-running" };
  }
  if (!player) {
    clock.id = null;
    return { state: "not-running" };
  }
  try {
    const { props } = player;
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
  const player = await findPlayer();
  if (!player) return;
  await call(player.name, MPRIS_PATH, PLAYER, member);
}

module.exports = { readTrack, control };
