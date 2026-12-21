// "Watch on another screen": serves VizJam's visuals to a browser elsewhere on
// the home network, such as a smart TV or a tablet. Off until it's turned on in
// Settings.
//
// The other screen runs the same visuals itself; this computer sends it what is
// playing and the live audio analysis (25 levels, about 60 moments a second),
// plus the look chosen in Settings. It's read-only: nothing on the network can
// control playback or change anything here.
//
//   GET /               the screen page (screen.html from the web build)
//   GET /assets/…       the page's scripts, styles, fonts and Fun Mode loops
//   GET /v1/stream      server-sent events: "hello", "track", "look", "feed"
//   GET /v1/art         the current song's artwork, from this computer
//
// Requests must name the computer by IP address, localhost or a .local name, so
// a web page can't reach the server by pointing its own domain at this
// computer (DNS rebinding).
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const PREFERRED_PORT = 4747;
const PORT_ATTEMPTS = 10;
const MAX_VIEWERS = 6;
const MAX_ART_BYTES = 8 * 1024 * 1024;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** This computer's addresses on the local network, most likely first. */
function localAddresses() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const entry of list || []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue; // no network yet
      // Virtual adapters (Docker, VPNs, VMs) aren't on the home network.
      if (/^(docker|br-|veth|vmnet|vboxnet|utun|tun|tap|zt|tailscale|wg)/i.test(name)) continue;
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address);
      const wired = /^(en|eth|wl|wlan|Wi-?Fi|Ethernet)/i.test(name);
      found.push({ address: entry.address, rank: (priv ? 0 : 2) + (wired ? 0 : 1) });
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map((entry) => entry.address);
}

// An IP literal, localhost or a .local (Bonjour) name, with an optional port.
function allowedHost(host) {
  return /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\]|localhost|[a-z0-9-]+(\.[a-z0-9-]+)*\.local)(:\d+)?$/i.test(host || "");
}

function createScreenServer({ webRoot, getTrack, onViewersChange = () => {}, log = () => {} }) {
  const viewers = new Set();
  let server = null;
  let port = null;
  let look = null;
  let art = { source: null, data: null, type: null, pending: null };

  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const broadcast = (event, data) => {
    if (!viewers.size) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of viewers) res.write(chunk);
  };

  // The viewer gets the track with its artwork pointed back at this server, so
  // it loads from here (same origin, works offline, no file paths).
  function shareTrack(track) {
    if (!track) return { state: "not-running" };
    const { artworkUrl, ...rest } = track;
    if (!artworkUrl) return rest;
    const version = encodeURIComponent(track.id || track.album || track.title || "art");
    return { ...rest, artworkUrl: `/v1/art?v=${version}` };
  }

  async function loadArt(source) {
    if (source.startsWith("data:")) {
      const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(source);
      if (!match) throw new Error("bad data url");
      const data = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));
      return { data, type: match[1] };
    }
    if (source.startsWith("file:") || source.startsWith("/")) {
      const file = source.startsWith("file:") ? fileURLToPath(source) : source;
      const data = await fs.promises.readFile(file);
      if (data.length > MAX_ART_BYTES) throw new Error("too large");
      return { data, type: TYPES[path.extname(file).toLowerCase()] || "image/jpeg" };
    }
    if (/^https?:/.test(source)) {
      const response = await fetch(source, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length > MAX_ART_BYTES) throw new Error("too large");
      return { data, type: response.headers.get("content-type") || "image/jpeg" };
    }
    throw new Error("unsupported artwork source");
  }

  async function serveArt(res) {
    const source = getTrack()?.artworkUrl;
    if (!source) {
      res.writeHead(404);
      return res.end();
    }
    try {
      if (art.source !== source) {
        if (!art.pending || art.pendingFor !== source) {
          art.pendingFor = source;
          art.pending = loadArt(source);
        }
        const loaded = await art.pending;
        art = { source, data: loaded.data, type: loaded.type, pending: null, pendingFor: null };
      }
      res.writeHead(200, { "Content-Type": art.type, "Cache-Control": "private, max-age=600" });
      res.end(art.data);
    } catch (err) {
      art.pending = null;
      log(`[screen] artwork unavailable: ${err.message || err}`);
      res.writeHead(502);
      res.end();
    }
  }

  function serveFile(res, urlPath) {
    let relative;
    try {
      relative = decodeURIComponent(urlPath === "/" ? "/screen.html" : urlPath);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const file = path.normalize(path.join(webRoot, relative));
    if (!file.startsWith(webRoot + path.sep)) {
      res.writeHead(404);
      return res.end();
    }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404);
        return res.end();
      }
      const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
      // Built assets have content hashes in their names, so they never change.
      const cache = relative.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
      res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Cache-Control": cache });
      fs.createReadStream(file).pipe(res);
    });
  }

  function openStream(req, res) {
    if (viewers.size >= MAX_VIEWERS) {
      res.writeHead(503);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.socket.setNoDelay(true);
    viewers.add(res);
    send(res, "hello", { app: "vizjam", computer: os.hostname().replace(/\.local$/i, "") });
    send(res, "track", shareTrack(getTrack()));
    if (look) send(res, "look", look);
    const keepAlive = setInterval(() => res.write(": ping\n\n"), 15000);
    req.on("close", () => {
      clearInterval(keepAlive);
      viewers.delete(res);
      onViewersChange(viewers.size);
    });
    onViewersChange(viewers.size);
    log(`[screen] viewer connected from ${req.socket.remoteAddress}`);
  }

  function handle(req, res) {
    if (!allowedHost(req.headers.host)) {
      res.writeHead(403);
      return res.end();
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      return res.end();
    }
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/v1/stream") return openStream(req, res);
    if (urlPath === "/v1/art") return serveArt(res);
    if (urlPath === "/index.html") {
      // The desktop page needs the desktop app; send viewers to the screen page.
      res.writeHead(302, { Location: "/" });
      return res.end();
    }
    return serveFile(res, urlPath);
  }

  function listen(attempt) {
    return new Promise((resolve, reject) => {
      const candidate = http.createServer(handle);
      candidate.once("error", (err) => {
        if (err.code === "EADDRINUSE" && attempt + 1 < PORT_ATTEMPTS) resolve(listen(attempt + 1));
        else reject(err);
      });
      candidate.listen(PREFERRED_PORT + attempt, "0.0.0.0", () => {
        server = candidate;
        port = PREFERRED_PORT + attempt;
        log(`[screen] sharing on port ${port}`);
        resolve(port);
      });
    });
  }

  return {
    async start() {
      if (server) return port;
      return listen(0);
    },
    stop() {
      for (const res of viewers) res.end();
      viewers.clear();
      onViewersChange(0);
      if (server) server.close();
      server = null;
      port = null;
    },
    status() {
      const addresses = localAddresses();
      return {
        on: Boolean(server),
        port,
        addresses: server ? addresses.map((address) => `${address}:${port}`) : [],
        viewers: viewers.size,
        // Which devices are watching (IPv4 without the "::ffff:" prefix), so
        // a TV VizJam opened can show as "Showing".
        watchers: [...new Set([...viewers].map((res) => String(res.socket.remoteAddress || "").replace(/^::ffff:/, "")))],
      };
    },
    track(track) {
      broadcast("track", shareTrack(track));
    },
    look(next) {
      look = next;
      broadcast("look", next);
    },
    feed(batch) {
      broadcast("feed", batch);
    },
    get watching() {
      return viewers.size > 0;
    },
  };
}

module.exports = { createScreenServer, localAddresses };
