// A local link for companion screens, such as a Spotify Car Thing running the
// VizJam DeskThing app. It shares what is playing and the music engine's live
// beat data, and accepts playback and volume commands.
//
// Only this computer can reach it: it listens on 127.0.0.1, accepts only
// localhost Host headers (so a web page can't reach it through DNS tricks) and
// refuses requests that carry a browser Origin.
//
//   GET  /v1/stream   Server-sent events: "track", "volume", "frame"
//   POST /v1/control  {"action": "playpause" | "play" | "pause" | "next" | "previous" | "volume", "value"?: number}
//   GET  /v1/status   {"app": "vizjam", "version", "clients"}
const http = require("node:http");
const { execFile } = require("node:child_process");

const DEFAULT_PORT = 47615;
const MAX_BODY = 4096;
const VOLUME_POLL_MS = 2000;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 3000 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())));
  });
}

// System output volume, 0-100. Windows isn't supported yet.
const volume = {
  supported: process.platform === "darwin" || process.platform === "linux",
  async get() {
    if (process.platform === "darwin") {
      const out = await run("osascript", ["-e", "output volume of (get volume settings)"]);
      const n = parseInt(out, 10);
      return Number.isFinite(n) ? n : undefined;
    }
    if (process.platform === "linux") {
      const out = await run("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]);
      const m = out.match(/(\d+)%/);
      return m ? parseInt(m[1], 10) : undefined;
    }
    return undefined;
  },
  async set(value) {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    if (process.platform === "darwin") await run("osascript", ["-e", `set volume output volume ${v}`]);
    else if (process.platform === "linux") await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${v}%`]);
    else throw new Error("Volume control isn't supported on this platform");
    return v;
  },
};

function createLink({ version, getTrack, control, onActiveChange, log = () => {} }) {
  const port = Number(process.env.VIZJAM_LINK_PORT) || DEFAULT_PORT;
  const clients = new Set();
  let server = null;
  let lastVolume;
  let volumeTimer = null;

  const send = (res, event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = (event, data) => {
    if (!clients.size) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(chunk);
  };

  async function pollVolume() {
    volumeTimer = null;
    if (!clients.size || !volume.supported) return;
    try {
      const v = await volume.get();
      if (v !== undefined && v !== lastVolume) {
        lastVolume = v;
        broadcast("volume", { volume: v });
      }
    } catch {
      // Leave the last known value.
    }
    if (clients.size) volumeTimer = setTimeout(pollVolume, VOLUME_POLL_MS);
  }

  function setActive() {
    onActiveChange(clients.size > 0);
    if (clients.size && !volumeTimer) pollVolume();
  }

  const isLocalHost = (host) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host || "");

  function json(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  }

  async function handleControl(req, res) {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_BODY) return json(res, 413, { error: "too large" });
    }
    let cmd;
    try {
      cmd = JSON.parse(body || "{}");
    } catch {
      return json(res, 400, { error: "bad json" });
    }
    const track = getTrack() || {};
    try {
      switch (cmd.action) {
        case "playpause":
        case "next":
        case "previous":
          await control(cmd.action);
          break;
        case "play":
          if (track.state !== "playing") await control("playpause");
          break;
        case "pause":
          if (track.state === "playing") await control("playpause");
          break;
        case "volume": {
          if (typeof cmd.value !== "number" || !Number.isFinite(cmd.value)) return json(res, 400, { error: "value" });
          lastVolume = await volume.set(cmd.value);
          broadcast("volume", { volume: lastVolume });
          break;
        }
        default:
          return json(res, 400, { error: "unknown action" });
      }
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { error: String(err && err.message ? err.message : err) });
    }
  }

  function handle(req, res) {
    if (!isLocalHost(req.headers.host) || req.headers.origin) {
      res.writeHead(403);
      return res.end();
    }
    const url = (req.url || "").split("?")[0];
    if (req.method === "GET" && url === "/v1/status") {
      return json(res, 200, { app: "vizjam", version, clients: clients.size, volume: volume.supported });
    }
    if (req.method === "POST" && url === "/v1/control") return handleControl(req, res);
    if (req.method === "GET" && url === "/v1/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.socket.setNoDelay(true);
      clients.add(res);
      send(res, "hello", { app: "vizjam", version, volume: volume.supported });
      send(res, "track", getTrack() || { state: "not-running" });
      if (lastVolume !== undefined) send(res, "volume", { volume: lastVolume });
      const keepAlive = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => {
        clearInterval(keepAlive);
        clients.delete(res);
        setActive();
      });
      setActive();
      return;
    }
    res.writeHead(404);
    res.end();
  }

  return {
    start() {
      server = http.createServer(handle);
      server.on("error", (err) => log(`[link] not available: ${err.code || err.message}`));
      server.listen(port, "127.0.0.1", () => log(`[link] listening on 127.0.0.1:${port}`));
    },
    stop() {
      for (const res of clients) res.end();
      clients.clear();
      if (server) server.close();
    },
    track(track) {
      broadcast("track", track);
    },
    frame(frame) {
      broadcast("frame", frame);
    },
    get active() {
      return clients.size > 0;
    },
  };
}

module.exports = { createLink };
