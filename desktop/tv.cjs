// Show VizJam on a TV with one click.
//
// LG webOS TVs (2014 on) take commands over a local websocket. Most answer an
// SSDP search; some newer ones don't, so VizJam also looks for LG's
// certificate on the control port. It finds them, pairs once (the TV asks "Allow VizJam?" the
// first time), then tells the TV's web browser to open VizJam's screen page.
// The pairing key is kept, so later it's just "Show". Everything stays on the
// local network.
"use strict";

const dgram = require("node:dgram");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const tls = require("node:tls");
const fs = require("node:fs");
const path = require("node:path");
const LGTV = require("lgtv2");

const SSDP_ADDRESS = "239.255.255.250";
const LG_SEARCH = "urn:lge-com:service:webos-second-screen:1";
const BROWSER_APP = "com.webos.app.browser";
const FORGET_AFTER_MS = 90 * 1000; // a TV not heard from in this long is "off"

function header(text, name) {
  const match = text.match(new RegExp(`^${name}:\\s*(.*)$`, "im"));
  return match ? match[1].trim() : "";
}

function fetchText(url, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (!done) {
        done = true;
        resolve(value);
      }
    };
    try {
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
          if (body.length > 64 * 1024) req.destroy();
        });
        res.on("end", () => finish(body));
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => finish(""));
    } catch {
      finish("");
    }
  });
}

function xmlField(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));
  return match ? match[1].replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"').trim() : "";
}

// ---------- TVs that don't answer SSDP ----------
const CONTROL_PORT = 3001; // webOS's secure control port
const AIRPLAY_PORT = 7000;

/** The text fields of a binary property list's top-level dictionary. */
function plistStrings(buffer) {
  const fields = {};
  try {
    if (buffer.toString("latin1", 0, 6) !== "bplist") return fields;
    const trailer = buffer.length - 32;
    const offsetSize = buffer[trailer + 6];
    const refSize = buffer[trailer + 7];
    const top = Number(buffer.readBigUInt64BE(trailer + 16));
    const table = Number(buffer.readBigUInt64BE(trailer + 24));
    const offsetOf = (ref) => buffer.readUIntBE(table + ref * offsetSize, offsetSize);
    // An object's length, and where its contents start.
    const sized = (at) => {
      const low = buffer[at] & 0x0f;
      if (low !== 0x0f) return [low, at + 1];
      const bytes = 1 << (buffer[at + 1] & 0x0f);
      return [buffer.readUIntBE(at + 2, bytes), at + 2 + bytes];
    };
    const text = (ref) => {
      const at = offsetOf(ref);
      const kind = buffer[at] >> 4;
      if (kind !== 5 && kind !== 6) return null;
      const [length, start] = sized(at);
      if (kind === 5) return buffer.toString("latin1", start, start + length);
      return Buffer.from(buffer.subarray(start, start + length * 2)).swap16().toString("utf16le");
    };
    const dict = offsetOf(top);
    if (buffer[dict] >> 4 !== 0xd) return fields;
    const [count, start] = sized(dict);
    for (let i = 0; i < count; i++) {
      const key = text(buffer.readUIntBE(start + i * refSize, refSize));
      const value = text(buffer.readUIntBE(start + (count + i) * refSize, refSize));
      if (key && value !== null) fields[key] = value;
    }
  } catch {} // not a list we can read: the TV still works, just without a name
  return fields;
}

function fetchPlist(ip, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = http.get({ host: ip, port: AIRPLAY_PORT, path: "/info", timeout: timeoutMs }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > 256 * 1024) req.destroy();
        else chunks.push(chunk);
      });
      res.on("end", () => resolve(plistStrings(Buffer.concat(chunks))));
      res.on("error", () => resolve({}));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve({}));
  });
}

function portOpen(ip, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/** Is this LG's control port? Its certificate says so (nothing is sent). */
function hasLgCertificate(ip, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: ip, port: CONTROL_PORT, rejectUnauthorized: false }, () => {
      const organisation = String(socket.getPeerCertificate()?.subject?.O ?? "");
      finish(/^LG Electronics/i.test(organisation));
    });
    const finish = (yes) => {
      socket.destroy();
      resolve(yes);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function probe(ip) {
  if (!(await portOpen(ip, CONTROL_PORT, 600)) || !(await hasLgCertificate(ip))) return null;
  const info = await fetchPlist(ip);
  return {
    // The AirPlay device id stays put when the TV's address changes.
    id: info.deviceID ? `lg-${info.deviceID.replace(/[^0-9a-f]/gi, "").toLowerCase()}` : `lg-${ip}`,
    name: (info.name ?? "").replace(/^\[LG\]\s*/i, "") || "LG TV",
    model: info.model ?? "",
    ip,
  };
}

/** Every other address on this computer's home networks (their /24 only). */
function neighbours() {
  const addresses = new Set();
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    if (/^(docker|br-|veth|virbr|vmnet|vEthernet|utun|tun|tap|wg|tailscale|bridge)/i.test(name)) continue;
    for (const entry of entries ?? []) {
      const isHome = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address);
      if (entry.family !== "IPv4" || entry.internal || !isHome) continue;
      const base = entry.address.split(".").slice(0, 3).join(".");
      for (let i = 1; i < 255; i++) if (`${base}.${i}` !== entry.address) addresses.add(`${base}.${i}`);
    }
  }
  return [...addresses];
}

async function probeAll(ips) {
  const tvs = [];
  const queue = [...ips];
  // A few dozen at a time: quick, without flooding the router.
  await Promise.all(
    Array.from({ length: 64 }, async () => {
      while (queue.length) {
        const tv = await probe(queue.shift());
        if (tv) tvs.push(tv);
      }
    }),
  );
  return tvs;
}

/**
 * Search the network for LG TVs. Resolves with [{id, name, model, ip}].
 * @param {string[]} knownIps  where TVs were last seen; checked before looking everywhere
 */
async function search({ timeoutMs = 2500, knownIps = [] } = {}) {
  const [answered, probed] = await Promise.all([
    ssdpSearch(timeoutMs),
    // Look everywhere only when no TV is where one was last seen.
    probeAll(knownIps).then((tvs) => (tvs.length ? tvs : probeAll(neighbours()))),
  ]);
  return [...answered, ...probed.filter((tv) => !answered.some((t) => t.ip === tv.ip))];
}

function ssdpSearch(timeoutMs) {
  return new Promise((resolve) => {
    const found = new Map();
    const pending = [];
    let socket;
    try {
      socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }
    socket.on("error", () => {});
    socket.on("message", (message, remote) => {
      const text = message.toString();
      const st = header(text, "ST") || header(text, "NT");
      if (!/webos-second-screen/i.test(st) && !/LGE|webOS/i.test(header(text, "SERVER"))) return;
      const usn = header(text, "USN");
      const id = (usn.match(/uuid:([^:]+)/i) || [])[1] || remote.address;
      if (found.has(id)) return;
      const tv = { id, name: "LG TV", model: "", ip: remote.address };
      found.set(id, tv);
      const location = header(text, "LOCATION");
      if (location) {
        pending.push(
          fetchText(location).then((xml) => {
            if (!xml) return;
            // LG names its TVs "[LG] webOS TV OLED65C1"; the brand prefix is noise.
            tv.name = xmlField(xml, "friendlyName").replace(/^\[LG\]\s*/i, "") || tv.name;
            tv.model = xmlField(xml, "modelName");
          }),
        );
      }
    });
    socket.bind(() => {
      const message = Buffer.from(
        `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP_ADDRESS}:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${LG_SEARCH}\r\n\r\n`,
      );
      // UDP gets lost; ask three times.
      for (const delay of [0, 400, 1100]) {
        setTimeout(() => {
          try {
            socket.send(message, 1900, SSDP_ADDRESS);
          } catch {}
        }, delay);
      }
    });
    setTimeout(async () => {
      try {
        socket.close();
      } catch {}
      await Promise.all(pending);
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

function sameSubnet(a, b) {
  const pa = a.split(".");
  const pb = b.split(".");
  return pa.length === 4 && pb.length === 4 && pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2];
}

/**
 * @param {object} options
 * @param {() => Record<string, {name: string, model?: string, ip: string, key?: string}>} options.getPaired
 * @param {(paired: object) => void} options.savePaired
 * @param {() => Promise<{port: number, addresses: string[]}>} options.ensureServer  starts the screen server
 * @param {() => string[]} options.watchers  addresses watching the screen page right now
 * @param {string} options.dataDir  where lgtv2 may keep certificates and MAC addresses
 * @param {() => void} options.onChange
 * @param {(line: string) => void} [options.log]
 */
function createTvs({ getPaired, savePaired, ensureServer, watchers, dataDir, onChange, log = () => {} }) {
  const found = new Map(); // id -> {id, name, model, ip, seenAt}
  const sessions = new Map(); // id -> {state, error}
  let searching = null;
  let searchedAt = 0;

  function setSession(id, state, error = null) {
    if (state) sessions.set(id, { state, error });
    else sessions.delete(id);
    onChange();
  }

  function list() {
    const paired = getPaired();
    const now = Date.now();
    const watching = new Set(watchers());
    const ids = new Set([...found.keys(), ...Object.keys(paired)]);
    return [...ids]
      .map((id) => {
        const seen = found.get(id);
        const saved = paired[id];
        const ip = seen?.ip ?? saved?.ip ?? "";
        const online = Boolean(seen && now - seen.seenAt < FORGET_AFTER_MS);
        let session = sessions.get(id);
        if (ip && watching.has(ip)) {
          // The TV's browser is connected: it's showing, whoever opened it.
          if (session?.state !== "shown") sessions.set(id, (session = { state: "shown", error: null }));
        } else if (session?.state === "shown") {
          // It was showing and has gone (closed on the TV, or switched off).
          sessions.delete(id);
          session = undefined;
        }
        const state = session?.state === "shown" ? "showing" : (session?.state ?? "idle");
        return {
          id,
          name: seen?.name ?? saved?.name ?? "LG TV",
          model: seen?.model ?? saved?.model ?? "",
          online,
          paired: Boolean(saved?.key),
          state,
          error: session?.error ?? null,
        };
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  }

  async function refresh() {
    if (searching) return searching;
    searching = (async () => {
      const known = [...found.values(), ...Object.values(getPaired())].map((tv) => tv.ip).filter(Boolean);
      const tvs = await search({ knownIps: [...new Set(known)] });
      const now = Date.now();
      for (const tv of tvs) {
        // The two searches name a TV differently. If it's one we already know
        // at this address, keep its id, so its pairing still applies.
        if (!getPaired()[tv.id]) {
          const same = Object.entries(getPaired()).find(([, saved]) => saved.ip === tv.ip)?.[0];
          const id = same ?? [...found.values()].find((seen) => seen.ip === tv.ip)?.id;
          if (id) tv.id = id;
        }
        found.set(tv.id, { ...tv, seenAt: now });
        // Keep a paired TV's address and name current (DHCP moves things).
        const paired = getPaired();
        if (paired[tv.id] && (paired[tv.id].ip !== tv.ip || paired[tv.id].name !== tv.name)) {
          savePaired({ ...paired, [tv.id]: { ...paired[tv.id], ip: tv.ip, name: tv.name, model: tv.model } });
        }
      }
      searchedAt = now;
      searching = null;
      onChange();
      return list();
    })();
    return searching;
  }

  // Connect to the TV, pairing if needed, then run fn(client). Resolves with
  // fn's result; the connection is closed afterwards.
  function withTv(id, fn) {
    const seen = found.get(id);
    const saved = getPaired()[id];
    const ip = seen?.ip ?? saved?.ip;
    if (!ip) return Promise.reject(Object.assign(new Error("not found"), { code: "offline" }));
    fs.mkdirSync(dataDir, { recursive: true });
    const file = path.join(dataDir, id.replace(/[^\w.-]/g, "_"));
    return new Promise((resolve, reject) => {
      let settled = false;
      const client = new LGTV({
        host: ip,
        clientKey: saved?.key ?? "",
        keyFile: file + ".key", // unused: the key lives in VizJam's settings
        certFile: file + ".cert",
        macFile: file + ".mac",
        saveKey(key, cb) {
          const paired = getPaired();
          savePaired({
            ...paired,
            [id]: { name: seen?.name ?? saved?.name ?? "LG TV", model: seen?.model ?? saved?.model ?? "", ip, key },
          });
          cb();
        },
        reconnect: false,
        timeout: 15000,
        handshakeTimeout: 6000,
      });
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(giveUp);
        setTimeout(() => {
          try {
            client.disconnect();
          } catch {}
        }, 500);
        if (err) reject(err);
        else resolve(value);
      };
      // A pairing prompt waits for the person; give them a minute.
      const giveUp = setTimeout(() => finish(Object.assign(new Error("timeout"), { code: "timeout" })), 70 * 1000);
      client.on("prompt", () => {
        log(`[tv] asking ${seen?.name ?? ip} to allow VizJam`);
        setSession(id, "pairing");
      });
      client.on("connect", () => {
        Promise.resolve()
          .then(() => fn(client))
          .then((value) => finish(null, value), (err) => finish(err));
      });
      client.on("error", (err) => {
        const message = String(err?.message || err);
        const code = /cancel|denied|reject|403/i.test(message)
          ? "declined"
          : /ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|ENETUNREACH|timeout/i.test(message)
            ? "offline"
            : "failed";
        finish(Object.assign(new Error(message), { code }));
      });
    });
  }

  // A paired TV that's off: send Wake-on-LAN to the network addresses
  // learned while it was on (works when the TV allows turning on over the
  // network), then look for it again.
  async function wakeIfAsleep(id) {
    const seen = found.get(id);
    if (seen && Date.now() - seen.seenAt < FORGET_AFTER_MS) return;
    let macs = [];
    try {
      const learned = JSON.parse(fs.readFileSync(path.join(dataDir, id.replace(/[^\w.-]/g, "_") + ".mac"), "utf8"));
      macs = [learned.wired, learned.wifi].filter(Boolean);
    } catch {}
    if (!macs.length) return;
    log(`[tv] waking ${getPaired()[id]?.name ?? id}`);
    await Promise.all(macs.map((mac) => LGTV.wake(mac).catch(() => {})));
    for (let i = 0; i < 4; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await refresh();
      if (found.has(id)) return;
    }
  }

  async function show(id) {
    setSession(id, "opening");
    try {
      await wakeIfAsleep(id);
      const server = await ensureServer();
      const saved = getPaired()[id];
      const ip = found.get(id)?.ip ?? saved?.ip ?? "";
      const address = server.addresses.find((a) => sameSubnet(a.split(":")[0], ip)) ?? server.addresses[0];
      if (!address) throw Object.assign(new Error("no network address"), { code: "network" });
      const target = `http://${address}/`;
      await withTv(id, (client) => {
        setSession(id, "opening");
        return client.request("ssap://system.launcher/open", { target });
      });
      log(`[tv] opened ${target} on ${found.get(id)?.name ?? ip}`);
      // "Showing" comes from the TV's browser actually connecting (see list);
      // if it hasn't within 20 s, say so.
      setTimeout(() => {
        list();
        if (sessions.get(id)?.state === "opening") setSession(id, "error", "slow");
      }, 20000);
    } catch (err) {
      log(`[tv] couldn't show on ${id}: ${err.message}`);
      setSession(id, "error", err.code || "failed");
    }
  }

  async function stop(id) {
    try {
      await withTv(id, (client) => client.request("ssap://system.launcher/close", { id: BROWSER_APP }));
    } catch (err) {
      log(`[tv] couldn't close the browser on ${id}: ${err.message}`);
    }
    setSession(id, null);
  }

  function forget(id) {
    const paired = { ...getPaired() };
    delete paired[id];
    savePaired(paired);
    sessions.delete(id);
    onChange();
  }

  return {
    list,
    refresh,
    show,
    stop,
    forget,
    get searchedAt() {
      return searchedAt;
    },
  };
}

module.exports = { createTvs, search, plistStrings };
