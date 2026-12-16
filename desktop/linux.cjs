// Linux-only helpers for the VizJam desktop app.
//
// Audio: Linux desktops route sound through PulseAudio or PipeWire (which
// speaks the PulseAudio protocol). Every output device has a "monitor" source
// carrying exactly what it plays. Chromium's loopback records the monitor of
// the default output, so VizJam hears whatever the computer plays, with no
// setup and no permission prompt. This file notices when the default output
// changes, so the page can start listening to the new one.
//
// Open at login: Electron can't do this on Linux, so VizJam writes the
// standard ~/.config/autostart entry (honoured by GNOME, KDE, Xfce, Cinnamon…).
const { app } = require("electron");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function pactl(args) {
  return new Promise((resolve, reject) => {
    // pactl translates its labels ("Name:", "Description:"), so ask for English.
    execFile("pactl", args, { timeout: 2500, env: { ...process.env, LC_ALL: "C" } }, (err, stdout) =>
      err ? reject(err) : resolve(String(stdout))
    );
  });
}

async function defaultSink() {
  try {
    const name = (await pactl(["get-default-sink"])).trim();
    if (name) return name;
  } catch {
    /* pactl older than 15 */
  }
  try {
    const info = await pactl(["info"]);
    return /^Default Sink:\s*(.+)$/m.exec(info)?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

// Chromium labels each input with the source's description, e.g.
// "Monitor of Built-in Audio Analog Stereo".
async function sourceDescription(sourceName) {
  const list = await pactl(["list", "sources"]);
  for (const block of list.split(/^Source #/m)) {
    const name = /^\s*Name:\s*(.+)$/m.exec(block)?.[1]?.trim();
    if (name === sourceName) return /^\s*Description:\s*(.+)$/m.exec(block)?.[1]?.trim() || null;
  }
  return null;
}

/** { sink, source, label } for the default output's monitor, or {} when unknown. */
async function defaultMonitor() {
  try {
    const sink = await defaultSink();
    if (!sink) return {};
    const source = `${sink}.monitor`;
    const label = await sourceDescription(source).catch(() => null);
    return { sink, source, label: label || undefined };
  } catch {
    return {};
  }
}

/** Calls back with the new sink whenever the default output changes (headphones, HDMI…). */
function watchDefaultSink(callback, everyMs = 3000) {
  let last;
  const timer = setInterval(async () => {
    const sink = await defaultSink();
    if (sink && last !== undefined && sink !== last) callback(sink);
    if (sink) last = sink;
  }, everyMs);
  defaultSink().then((sink) => {
    if (last === undefined && sink) last = sink;
  });
  return () => clearInterval(timer);
}

// ---------- open at login ----------
const autostartFile = () =>
  path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart", "vizjam.desktop");

// An AppImage moves with the user's file, so point at the AppImage itself.
function launchCommand() {
  const exe = process.env.APPIMAGE || process.execPath;
  return `"${exe.replace(/(["\\$`])/g, "\\$1")}" --hidden`;
}

function getOpenAtLogin() {
  try {
    const entry = fs.readFileSync(autostartFile(), "utf8");
    return !/^Hidden\s*=\s*true/m.test(entry) && !/^X-GNOME-Autostart-enabled\s*=\s*false/m.test(entry);
  } catch {
    return false;
  }
}

function setOpenAtLogin(enabled) {
  const file = autostartFile();
  if (!enabled) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=VizJam",
      "Comment=Live audio-reactive visuals for Spotify",
      `Exec=${launchCommand()}`,
      "Icon=vizjam",
      "Terminal=false",
      "X-GNOME-Autostart-enabled=true",
      "",
    ].join("\n")
  );
}

/** The AppImage moved or was updated: keep the login entry pointing at it. */
function refreshOpenAtLogin() {
  if (getOpenAtLogin()) setOpenAtLogin(true);
}

/** How this copy was installed, for update downloads. */
function packageFormat() {
  if (process.env.APPIMAGE) return "AppImage";
  if (app.isPackaged && process.execPath.startsWith("/opt/")) return "deb";
  return null;
}

module.exports = { defaultMonitor, watchDefaultSink, getOpenAtLogin, setOpenAtLogin, refreshOpenAtLogin, packageFormat };
