// VizJam desktop app (macOS, Windows and Linux).
//
// - Serves the existing visualizer (viz-frontend/build) from vizjam://app.
// - macOS and Windows: answers the page's getDisplayMedia() call with the
//   computer's own audio (loopback), so there is no share picker. macOS asks
//   once for permission; Windows doesn't ask.
// - Linux: the page records the monitor of the current output device
//   (PulseAudio/PipeWire); this process tells it which one (linux.cjs).
// - Polls the Spotify desktop app for the current track and relays it to the
//   page; play/pause/next go back the same way (AppleScript / Windows media
//   controls / MPRIS).
// - Lives in the menu bar (the tray on Windows and Linux) and can open itself
//   when music starts.
// - Checks GitHub Releases for new versions.
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  screen,
  desktopCapturer,
  ipcMain,
  nativeImage,
  net,
  protocol,
  session,
  shell,
  systemPreferences,
} = require("electron");
const fs = require("node:fs");
const { execFile, execFileSync } = require("node:child_process");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const spotify = require("./spotify.cjs");
const { createLink } = require("./link.cjs");
const { createScreenServer } = require("./screen.cjs");
const { createCast } = require("./cast.cjs");
const { createTvs } = require("./tv.cjs");
const updates = require("./updates.cjs");

const IS_MAC = process.platform === "darwin";
const IS_LINUX = process.platform === "linux";
const IS_WIN = process.platform === "win32";
const linux = IS_LINUX ? require("./linux.cjs") : null;
// Started by the login entry: stay in the tray until music starts.
const START_HIDDEN = process.argv.includes("--hidden");

// Test aid: VIZJAM_LOG_FILE=path copies the app's log there too (Windows apps
// have no console to print to).
if (process.env.VIZJAM_LOG_FILE) {
  const logFile = process.env.VIZJAM_LOG_FILE;
  for (const level of ["log", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      try {
        fs.appendFileSync(logFile, args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ") + "\n");
      } catch {
        /* keep running without the copy */
      }
    };
  }
}

const DEV_URL = process.env.VIZJAM_DEV_URL; // e.g. http://localhost:3000 (Vite)
// Comma-separated debug flags for the page, e.g. VIZJAM_DEBUG=level,keep-video
const DEBUG_FLAGS = process.env.VIZJAM_DEBUG || "";
const APP_ORIGIN = "vizjam://app";
const WEB_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, "web")
  : path.join(__dirname, "..", "viz-frontend", "build");
const POLL_MS = 1000;
const IDLE_POLL_MS = 2500;
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

protocol.registerSchemesAsPrivileged([
  {
    scheme: "vizjam",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

// One VizJam at a time. A second launch tells the running copy its version and
// where it lives: if it's newer (a fresh install while the old copy sat in the
// tray), the old copy restarts as the new one instead of just showing itself.
const launchedFrom = process.env.APPIMAGE || process.execPath;
if (!app.requestSingleInstanceLock({ version: app.getVersion(), exec: launchedFrom })) app.quit();

function isNewerVersion(candidate, current) {
  const parts = (v) => String(v).split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  const [a, b] = [parts(candidate), parts(current)];
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const defaults = { openWhenMusicStarts: true, bounds: null, skippedVersion: null, screenSharing: false, tvs: {}, tvSound: false, mutedForTv: false };
let settings = { ...defaults };
function loadSettings() {
  try {
    settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) };
  } catch {
    settings = { ...defaults };
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error("Could not save settings:", err);
  }
}

// ---------- window ----------
let win = null;
let tray = null;
let quitting = false;
let lastTrack = { state: "not-running" };

function pageUrl() {
  return DEV_URL || `${APP_ORIGIN}/index.html`;
}

function isOwnPage(url) {
  try {
    const u = new URL(url);
    // Node reports custom schemes' origin as "null", so compare the parts.
    if (`${u.protocol}//${u.host}` === APP_ORIGIN) return true;
    return Boolean(DEV_URL) && u.origin === new URL(DEV_URL).origin;
  } catch {
    return false;
  }
}

// Reuse the last window position, unless that display is gone.
function savedBounds() {
  const b = settings.bounds;
  if (!b || !b.width || !b.height) return { width: 1280, height: 800 };
  const visible = screen.getAllDisplays().some(({ workArea: w }) =>
    b.x < w.x + w.width && b.x + b.width > w.x && b.y < w.y + w.height && b.y + b.height > w.y
  );
  return visible ? b : { width: b.width, height: b.height };
}

let boundsTimer = null;
function rememberBounds() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    settings.bounds = win.getNormalBounds();
    saveSettings();
  }, 400);
}

function createWindow() {
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 480,
    minHeight: 320,
    title: "VizJam",
    backgroundColor: "#07090d",
    ...(IS_MAC ? { titleBarStyle: "hiddenInset" } : {}),
    // Windows and Linux: the window's own icon, and the menu bar tucked away
    // (Alt shows it).
    ...(!IS_MAC ? { icon: path.join(__dirname, "assets", "icon.png"), autoHideMenuBar: true } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [`--vizjam-debug=${DEBUG_FLAGS}`],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Keep animating and analysing audio when the window is in the background.
      backgroundThrottling: false,
    },
  });

  let firstShow = true;
  win.once("ready-to-show", () => {
    if (!(firstShow && START_HIDDEN)) win.show();
    firstShow = false;
  });
  win.on("resize", rememberBounds);
  win.on("move", rememberBounds);
  // Tell the page when nobody can see it, so it stops drawing.
  for (const event of ["show", "hide", "minimize", "restore"]) win.on(event, sendWindowVisible);
  // Closing the window keeps VizJam in the menu bar; Quit lives in the menu.
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  // Links (if any) open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isOwnPage(url)) event.preventDefault();
  });

  win.loadURL(pageUrl());
  if (DEBUG_FLAGS.split(",").includes("level")) watchLevel();
  if (DEBUG_FLAGS.split(",").includes("engine")) watchEngine();
}

// Debug: log the live audio level every 2s (VIZJAM_DEBUG=level).
function watchLevel() {
  const started = Date.now();
  setInterval(async () => {
    if (!win || win.isDestroyed()) return;
    try {
      const level = await win.webContents.executeJavaScript("JSON.stringify(window.__vizjamLevel ?? null)");
      const t = ((Date.now() - started) / 1000).toFixed(0).padStart(3);
      console.log(`[level] t=${t}s ${level} spotify=${lastTrack.state}:${lastTrack.title ?? ""}`);
    } catch {
      /* page reloading */
    }
  }, 2000);
}

// Debug: log what the music engine hears every 2s (VIZJAM_DEBUG=engine).
function watchEngine() {
  const started = Date.now();
  setInterval(async () => {
    if (!win || win.isDestroyed()) return;
    try {
      const state = await win.webContents.executeJavaScript(`(() => {
        const m = window.__vizjamMusic?.();
        if (!m) return null;
        return { bpm: Math.round(m.beat.bpm * 10) / 10, locked: m.beat.locked, confidence: Math.round(m.beat.confidence * 100) / 100,
          section: m.section.kind, energy: Math.round(m.energy * 100) / 100, kicksPerSec: m.kick.rate, silent: m.silent };
      })()`);
      const t = ((Date.now() - started) / 1000).toFixed(0).padStart(3);
      console.log(`[engine] t=${t}s ${JSON.stringify(state)} spotify=${lastTrack.state}:${lastTrack.title ?? ""}`);
    } catch {
      /* page reloading */
    }
  }, 2000);
}

function showWindow({ fullscreen } = {}) {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (fullscreen !== undefined) win.setFullScreen(fullscreen);
}

// ---------- audio: loopback instead of the share picker ----------
function setUpAudio() {
  // Fun Mode training exports save straight to ~/Downloads/VizJam Training,
  // then show in Finder, with no save dialog.
  session.defaultSession.on("will-download", (_event, item) => {
    const folder = path.join(app.getPath("downloads"), "VizJam Training");
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, path.basename(item.getFilename()));
    item.setSavePath(target);
    item.once("done", (_e, state) => {
      if (state === "completed") shell.showItemInFolder(target);
    });
  });

  // Lets the page see device names (Linux picks its monitor source by name).
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) =>
    permission === "media" && isOwnPage(origin || wc?.getURL() || "")
  );

  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const allowed = ["media", "display-capture"].includes(permission);
    const ok = allowed && isOwnPage(details.requestingUrl || wc.getURL());
    if (process.env.VIZJAM_SELFTEST) {
      console.log(`[selftest] permission ${permission} from ${details.requestingUrl} -> ${ok}`);
    }
    callback(ok);
  });

  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      // Calling back without a video source rejects the page's request.
      const deny = () => {
        try {
          callback({});
        } catch {
          /* Electron throws here, but the page still gets a rejection */
        }
      };
      if (!isOwnPage(request.frame?.url || request.securityOrigin || "")) {
        deny();
        return;
      }
      try {
        // A video source is required alongside loopback audio; the page stops
        // the video track immediately and only keeps the audio.
        if (IS_LINUX) {
          // VizJam's own window: no screen recording, and no screen-picker
          // dialog on Wayland desktops.
          callback({ video: request.frame, audio: "loopback" });
          return;
        }
        const [screen] = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        callback({ video: screen, audio: "loopback" });
      } catch (err) {
        console.error("Audio capture failed:", err?.message ?? err);
        deny();
      }
      if (process.env.VIZJAM_SELFTEST) {
        console.log("[selftest] display-media request handled");
      }
    },
    { useSystemPicker: false }
  );
}

// ---------- Spotify track info ----------
let pollTimer = null;
async function poll() {
  const track = await spotify.readTrack();
  const startedPlaying = track.state === "playing" && lastTrack.state !== "playing";
  const changedSong = track.id && track.id !== lastTrack.id;
  lastTrack = track;

  if (win && !win.isDestroyed()) win.webContents.send("track", track);
  link?.track(track);
  screenShare?.track(track);
  if (startedPlaying && settings.openWhenMusicStarts && (!win || !win.isVisible())) {
    showWindow();
  }
  if (startedPlaying || changedSong || track.state !== "playing") updateTrayMenu();

  pollTimer = setTimeout(poll, track.state === "playing" ? POLL_MS : IDLE_POLL_MS);
}

ipcMain.handle("track:get", () => lastTrack);

function windowVisible() {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}
function sendWindowVisible() {
  if (win && !win.isDestroyed()) win.webContents.send("window:visible", windowVisible());
}
ipcMain.handle("window:visible", () => windowVisible());

// ---------- companion screens (the Car Thing) ----------
// The page publishes beat data only while something is connected.
let link = null;
ipcMain.on("link:frame", (_event, frame) => link?.frame(frame));
ipcMain.handle("link:active", () => Boolean(link?.active));

// ---------- watch on another screen (a TV, a tablet) ----------
// Off until turned on in Settings. The page publishes its analysis only while
// another screen is watching.
let screenShare = null;
let screenError = null;
function screenStatus() {
  return { ...(screenShare ? screenShare.status() : { on: false, addresses: [], viewers: 0 }), sound: Boolean(settings.tvSound), playing: Boolean(cast?.playing), error: screenError };
}
function sendScreenStatus() {
  if (win && !win.isDestroyed()) win.webContents.send("screen:status", screenStatus());
}
async function setScreenSharing(on) {
  screenError = null;
  if (!screenShare) return screenStatus();
  if (on) {
    try {
      await screenShare.start();
    } catch (err) {
      screenError = err.code === "EADDRINUSE" ? "busy" : "unavailable";
      console.error("[screen] could not start:", err.message || err);
    }
  } else {
    screenShare.stop();
  }
  sendScreenStatus();
  return screenStatus();
}
ipcMain.on("screen:feed", (_event, batch) => screenShare?.feed(batch));
// The TV gets the picture and the sound as live video (cast.cjs).
let cast = null;
ipcMain.on("cast:offer", (_event, id, sdp) => cast?.offered(String(id), typeof sdp === "string" ? sdp : null));
ipcMain.on("cast:state", (_event, id, state) => cast?.state(String(id), String(state)));
ipcMain.on("cast:key", (_event, key) => cast?.key(String(key)));
ipcMain.handle("screen:sound", (_event, on) => {
  settings.tvSound = Boolean(on);
  saveSettings();
  cast?.setSound(settings.tvSound);
  muteForTv();
  sendScreenStatus();
  return screenStatus();
});
// While the TV plays the sound, mute this Mac so it isn't heard twice (VizJam
// still hears it), and put it back afterwards. Elsewhere muting would silence
// what VizJam hears too, so the computer keeps playing.
let unmuteTimer = null;
const UNMUTE = ["-e", "set volume output muted false"];
function muteForTv() {
  if (!IS_MAC) return;
  clearTimeout(unmuteTimer);
  const wanted = () => settings.tvSound && Boolean(cast?.playing);
  if (!wanted()) {
    // A short wait, so a Wi-Fi hiccup on the TV doesn't bring the Mac back in.
    unmuteTimer = setTimeout(unmuteAfterTv, settings.tvSound ? 3000 : 0);
    return;
  }
  if (settings.mutedForTv) return;
  execFile("osascript", ["-e", "output muted of (get volume settings)"], (err, out) => {
    // Already muted by hand, or an output with no mute: leave it alone.
    if (err || String(out).trim() !== "false" || !wanted()) return;
    settings.mutedForTv = true;
    saveSettings();
    execFile("osascript", ["-e", "set volume output muted true"], () => {});
  });
}
function unmuteAfterTv() {
  if (!settings.mutedForTv) return;
  settings.mutedForTv = false;
  saveSettings();
  execFile("osascript", UNMUTE, () => {});
}
ipcMain.on("screen:look", (_event, look) => screenShare?.look(look));
ipcMain.handle("screen:status", () => screenStatus());
ipcMain.handle("screen:set", async (_event, on) => {
  settings.screenSharing = Boolean(on);
  saveSettings();
  return setScreenSharing(Boolean(on));
});

// ---------- one-click TVs (LG webOS) ----------
// "Show" pairs once, then opens the screen page in the TV's browser. The
// server comes on for it even when the Settings switch is off, and goes off
// again a couple of minutes after the last screen leaves.
let tvs = null;
let idleStop = null;
function sendTvs() {
  if (win && !win.isDestroyed() && tvs) win.webContents.send("tv:changed", tvs.list());
}
function stopServerWhenIdle(viewers) {
  clearTimeout(idleStop);
  if (viewers > 0 || settings.screenSharing || !screenShare?.status().on) return;
  idleStop = setTimeout(() => {
    const busy = tvs?.list().some((tv) => tv.state === "opening" || tv.state === "pairing");
    if (!settings.screenSharing && !busy && screenShare && screenShare.status().viewers === 0) setScreenSharing(false);
  }, 2 * 60 * 1000);
}
ipcMain.handle("tv:list", () => {
  if (tvs && Date.now() - tvs.searchedAt > 15000) tvs.refresh();
  return tvs ? tvs.list() : [];
});
ipcMain.handle("tv:refresh", () => (tvs ? tvs.refresh() : []));
ipcMain.handle("tv:show", (_event, id) => tvs?.show(String(id)));
ipcMain.handle("tv:stop", (_event, id) => tvs?.stop(String(id)));
ipcMain.handle("tv:forget", (_event, id) => tvs?.forget(String(id)));

// ---------- Linux audio output changes ----------
function watchAudioOutput() {
  if (!linux) return;
  // Headphones plugged in, HDMI picked, etc.: follow the new output.
  linux.watchDefaultSink((sink) => {
    if (win && !win.isDestroyed()) win.webContents.send("audio-source", sink);
  });
}

// ---------- updates ----------
let availableUpdate = null;
async function runUpdateCheck({ manual = false } = {}) {
  try {
    const found = await updates.checkForUpdate();
    const isNew = found && found.version !== availableUpdate?.version;
    availableUpdate = found;
    updateTrayMenu();
    buildAppMenu();
    if (manual) {
      if (found) promptForUpdate(found);
      else {
        await dialog.showMessageBox({
          type: "info",
          message: "VizJam is up to date",
          detail: `You're running version ${app.getVersion()}.`,
        });
      }
    } else if (isNew && found.version !== settings.skippedVersion && Notification.isSupported()) {
      const note = new Notification({
        title: `VizJam ${found.version} is available`,
        body: "Click to download the new version.",
      });
      note.on("click", () => promptForUpdate(found));
      note.show();
    }
  } catch (err) {
    console.error("Update check failed:", err?.message ?? err);
    if (manual) {
      dialog.showMessageBox({
        type: "warning",
        message: "Couldn't check for updates",
        detail: "Check your internet connection and try again.",
      });
    }
  }
}

async function promptForUpdate(found) {
  const { response } = await dialog.showMessageBox({
    type: "info",
    message: `VizJam ${found.version} is available`,
    detail: `You have ${app.getVersion()}. ${updates.installHint()} Your settings are kept.`,
    buttons: ["Download", "Release Notes", "Skip This Version", "Later"],
    defaultId: 0,
    cancelId: 3,
  });
  if (response === 0) shell.openExternal(found.url);
  if (response === 1) shell.openExternal(found.notesUrl);
  if (response === 2) {
    settings.skippedVersion = found.version;
    saveSettings();
  }
}

// ---------- app menu ----------
function buildAppMenu() {
  const updateItem = availableUpdate
    ? { label: `Download VizJam ${availableUpdate.version}…`, click: () => promptForUpdate(availableUpdate) }
    : { label: "Check for Updates…", click: () => runUpdateCheck({ manual: true }) };
  const devItems = app.isPackaged
    ? []
    : [{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }];

  const macOnly = (items) => (IS_MAC ? items : []);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "VizJam",
        submenu: [
          IS_WIN
            ? { label: "About VizJam", click: () => showAbout() }
            : { role: "about", label: "About VizJam" },
          {
            label: "Settings…",
            accelerator: "CommandOrControl+,",
            click: () => {
              showWindow();
              win?.webContents.send("command", "open-settings");
            },
          },
          updateItem,
          { type: "separator" },
          ...macOnly([{ role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }]),
          { role: "quit", label: "Quit VizJam", accelerator: "CommandOrControl+Q" },
        ],
      },
      ...macOnly([{ role: "editMenu" }]),
      {
        label: "View",
        submenu: [
          { role: "togglefullscreen" },
          { type: "separator" },
          {
            label: "Train Fun Mode…",
            click: () => {
              showWindow();
              const url = new URL(win.webContents.getURL());
              if (url.searchParams.has("train")) url.searchParams.delete("train");
              else url.searchParams.set("train", "1");
              win.loadURL(url.toString());
            },
          },
          ...devItems,
        ],
      },
      {
        label: "Playback",
        submenu: [
          { label: "Play/Pause", accelerator: "Space", registerAccelerator: false, click: () => spotify.control("playpause").catch(() => {}) },
          { label: "Next Track", accelerator: "CommandOrControl+Right", click: () => spotify.control("next").catch(() => {}) },
          { label: "Previous Track", accelerator: "CommandOrControl+Left", click: () => spotify.control("previous").catch(() => {}) },
        ],
      },
      ...macOnly([{ role: "windowMenu" }]),
      {
        role: "help",
        submenu: [
          { label: "VizJam Website", click: () => shell.openExternal("https://vizjam.app") },
          { label: "Release Notes", click: () => shell.openExternal(updates.RELEASES_PAGE) },
        ],
      },
    ])
  );
}

// Windows has no built-in About panel.
function showAbout() {
  dialog.showMessageBox({
    type: "info",
    title: "About VizJam",
    message: `VizJam ${app.getVersion()}`,
    detail: "Live audio-reactive visuals for Spotify.\nhttps://vizjam.app",
    icon: nativeImage.createFromPath(path.join(__dirname, "assets", "icon.png")),
  });
}

// macOS privacy permissions. Before macOS 14.2, system audio comes with the
// Screen Recording permission; once denied, macOS only lets the user turn it
// on in System Settings (and the app must be reopened).
ipcMain.handle("permissions:get", () =>
  process.platform === "darwin"
    ? { screen: systemPreferences.getMediaAccessStatus("screen") }
    : {}
);
const SETTINGS_PANES = {
  screen: "Privacy_ScreenCapture",
  automation: "Privacy_Automation",
};
ipcMain.handle("permissions:open", (_event, which) => {
  const pane = SETTINGS_PANES[which];
  if (pane) shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
});
// If macOS remembers an old VizJam (e.g. from a differently signed build),
// System Settings can show the switch on while this copy is still denied.
// Resetting VizJam's own entry makes macOS ask again from scratch.
ipcMain.handle("permissions:reset", () => {
  try {
    execFileSync("tccutil", ["reset", "ScreenCapture", "app.vizjam.desktop"], { timeout: 5000 });
  } catch (err) {
    console.error("Permission reset failed:", err?.message ?? err);
  }
  app.relaunch();
  quitting = true;
  app.exit(0);
});
// Open at login: macOS login items; Windows' Run key (started hidden in the
// tray, like Linux); Linux autostart entry (linux.cjs).
const LOGIN_ARGS = ["--hidden"];
function getOpenAtLogin() {
  if (!app.isPackaged) return null;
  if (linux) return linux.getOpenAtLogin();
  return app.getLoginItemSettings(IS_WIN ? { args: LOGIN_ARGS } : undefined).openAtLogin;
}
function setOpenAtLogin(enabled) {
  if (!app.isPackaged) return;
  if (linux) linux.setOpenAtLogin(enabled);
  else app.setLoginItemSettings({ openAtLogin: enabled, ...(IS_WIN ? { args: LOGIN_ARGS } : {}) });
}
function currentPrefs() {
  return {
    openWhenMusicStarts: settings.openWhenMusicStarts,
    openAtLogin: getOpenAtLogin(),
  };
}
ipcMain.handle("prefs:get", () => currentPrefs());
ipcMain.handle("prefs:set", (_event, patch) => {
  if (patch && typeof patch.openWhenMusicStarts === "boolean") {
    settings.openWhenMusicStarts = patch.openWhenMusicStarts;
    saveSettings();
  }
  if (patch && typeof patch.openAtLogin === "boolean") setOpenAtLogin(patch.openAtLogin);
  updateTrayMenu();
  return currentPrefs();
});

ipcMain.handle("app:relaunch", () => {
  app.relaunch();
  quitting = true;
  app.exit(0);
});
ipcMain.handle("control", async (_event, action) => {
  await spotify.control(action);
  clearTimeout(pollTimer);
  setTimeout(poll, 150); // reflect the change quickly
});

// ---------- menu bar ----------
let trayKey = "";
function updateTrayMenu() {
  if (!tray) return;
  const t = lastTrack;
  // Rebuild only when something shown changes (Linux trays redraw on every rebuild).
  const key = JSON.stringify([t.state, t.title, t.artist, t.error, availableUpdate?.version, settings.openWhenMusicStarts, getOpenAtLogin()]);
  if (key === trayKey) return;
  trayKey = key;
  const nowPlaying =
    t.error === "not-authorized"
      ? "Allow VizJam to control Spotify in System Settings"
      : t.error === "unavailable"
        ? IS_WIN
          ? "Can't read Windows' media controls"
          : "Spotify isn't installed"
        : t.title
        ? `${t.state === "playing" ? "▶" : "❚❚"}  ${t.title} — ${t.artist}`
        : t.state === "not-running"
          ? "Spotify isn't open"
          : "Nothing playing";

  const loginItem = app.isPackaged
    ? [
        {
          label: "Open at Login",
          type: "checkbox",
          checked: Boolean(getOpenAtLogin()),
          click: (item) => {
            setOpenAtLogin(item.checked);
            updateTrayMenu();
          },
        },
      ]
    : [];
  // Linux tray menus (StatusNotifier) can't show shortcuts; GTK complains if asked to.
  const shortcut = (accelerator) => (IS_MAC ? { accelerator } : {});

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: nowPlaying, enabled: false },
      ...(availableUpdate
        ? [{ label: `Download VizJam ${availableUpdate.version}…`, click: () => promptForUpdate(availableUpdate) }]
        : []),
      { type: "separator" },
      { label: "Show Visualizer", ...shortcut("CommandOrControl+Shift+V"), click: () => showWindow() },
      { label: "Full Screen", click: () => showWindow({ fullscreen: true }) },
      {
        label: "Settings…",
        click: () => {
          showWindow();
          win?.webContents.send("command", "open-settings");
        },
      },
      { type: "separator" },
      { label: "Play/Pause", enabled: t.state !== "not-running", click: () => spotify.control("playpause").catch(() => {}) },
      { label: "Next Track", enabled: t.state !== "not-running", click: () => spotify.control("next").catch(() => {}) },
      { type: "separator" },
      {
        label: "Open When Music Starts",
        type: "checkbox",
        checked: settings.openWhenMusicStarts,
        click: (item) => {
          settings.openWhenMusicStarts = item.checked;
          saveSettings();
          updateTrayMenu();
        },
      },
      ...loginItem,
      { type: "separator" },
      { label: "Quit VizJam", ...shortcut("CommandOrControl+Q"), click: () => app.quit() },
    ])
  );
  tray.setToolTip(t.title ? `VizJam — ${t.title}` : "VizJam");
}

function createTray() {
  let icon;
  if (IS_MAC) {
    icon = nativeImage.createFromPath(path.join(__dirname, "assets", "trayTemplate.png"));
    icon.setTemplateImage(true);
  } else {
    // Windows and Linux trays can be light or dark, so use the full-colour mark.
    icon = nativeImage.createFromPath(path.join(__dirname, "assets", "tray-linux.png"));
    if (IS_WIN) icon = icon.resize({ width: 32, height: 32, quality: "best" });
  }
  tray = new Tray(icon);
  if (!IS_MAC) tray.on("click", () => showWindow()); // trays that report clicks
  updateTrayMenu();
}

// ---------- app lifecycle ----------
app.on("second-instance", (_event, _argv, _cwd, data) => {
  const exec = typeof data?.exec === "string" ? data.exec : null;
  if (app.isPackaged && exec && fs.existsSync(exec) && isNewerVersion(data.version, app.getVersion())) {
    console.log(`[vizjam] ${data.version} was opened while ${app.getVersion()} was running; switching to it`);
    // Keep switches this copy was started with (e.g. --no-sandbox), but show the window.
    const args = process.argv.slice(1).filter((arg) => arg.startsWith("--") && arg !== "--hidden");
    app.relaunch({ execPath: exec, args });
    app.quit();
    return;
  }
  showWindow();
});
app.on("activate", () => showWindow()); // dock icon click
app.on("before-quit", () => {
  quitting = true;
  link?.stop();
  cast?.stop();
  screenShare?.stop();
  clearTimeout(unmuteTimer);
  if (settings.mutedForTv) {
    settings.mutedForTv = false;
    saveSettings();
    try {
      execFileSync("osascript", UNMUTE, { timeout: 2000 });
    } catch {}
  }
  if (IS_WIN) spotify.stopHelper?.();
});

// Windows: notifications and the taskbar group belong to VizJam (the
// installer's shortcut carries the same id).
if (IS_WIN) app.setAppUserModelId("app.vizjam.desktop");

app.whenReady().then(() => {
  loadSettings();
  app.setAboutPanelOptions({
    applicationName: "VizJam",
    applicationVersion: app.getVersion(),
    copyright: "Live audio-reactive visuals for Spotify",
    website: "https://vizjam.app",
    ...(IS_LINUX ? { iconPath: path.join(__dirname, "assets", "icon.png") } : {}),
  });
  if (linux && app.isPackaged) linux.refreshOpenAtLogin();
  buildAppMenu();
  protocol.handle("vizjam", (request) => {
    const { pathname } = new URL(request.url);
    let file = path.normalize(path.join(WEB_ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(WEB_ROOT)) return new Response("Not found", { status: 404 });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(WEB_ROOT, "index.html"); // single-page app fallback
    }
    return net.fetch(pathToFileURL(file).toString());
  });

  if (!DEV_URL && !fs.existsSync(path.join(WEB_ROOT, "index.html"))) {
    console.error(`No web build at ${WEB_ROOT}. Run "npm run web:build" first.`);
  }

  setUpAudio();
  createTray();
  createWindow();
  watchAudioOutput();
  link = createLink({
    version: app.getVersion(),
    getTrack: () => lastTrack,
    control: (action) => spotify.control(action),
    onActiveChange: (active) => {
      if (win && !win.isDestroyed()) win.webContents.send("link:active", active);
    },
    log: (line) => console.log(line),
  });
  link.start();
  screenShare = createScreenServer({
    webRoot: WEB_ROOT,
    getTrack: () => lastTrack,
    onViewersChange: (count, tvCount) => {
      cast?.watching(tvCount);
      if (win && !win.isDestroyed()) win.webContents.send("screen:watching", count > 0);
      sendScreenStatus();
      sendTvs();
      stopServerWhenIdle(count);
    },
    cast: { offer: () => cast.offer(), answer: (id, sdp) => cast.answer(id, sdp) },
    log: (line) => console.log(line),
  });
  cast = createCast({
    getPage: () => win,
    getSceneUrl: () => {
      const { port } = screenShare.status();
      return port ? `http://127.0.0.1:${port}/screen.html?scene=1` : null;
    },
    soundOn: () => settings.tvSound,
    onPlaying: () => {
      muteForTv();
      sendScreenStatus();
    },
    log: (line) => console.log(line),
  });
  unmuteAfterTv(); // in case VizJam stopped unexpectedly while the TV was playing
  if (settings.screenSharing) setScreenSharing(true);
  tvs = createTvs({
    getPaired: () => settings.tvs || {},
    savePaired: (paired) => {
      settings.tvs = paired;
      saveSettings();
    },
    ensureServer: async () => {
      if (!screenShare.status().on) await setScreenSharing(true);
      const status = screenShare.status();
      if (!status.on) throw Object.assign(new Error("server didn't start"), { code: screenError || "unavailable" });
      return status;
    },
    watchers: () => screenShare?.status().watchers ?? [],
    dataDir: path.join(app.getPath("userData"), "tvs"),
    onChange: sendTvs,
    log: (line) => console.log(line),
  });
  // Look once at start, so the cast button knows whether there's a TV.
  setTimeout(() => tvs.refresh(), 4000);
  poll();
  if (process.env.VIZJAM_SELFTEST) selfTest();
  if (app.isPackaged) {
    setTimeout(() => runUpdateCheck(), 15000);
    setInterval(() => runUpdateCheck(), UPDATE_CHECK_MS);
  }
});

// Dev aid: VIZJAM_SELFTEST=1 logs whether loopback audio actually arrives and
// how loud it is, plus what Spotify reports, without anyone looking at the UI.
function selfTest() {
  win.webContents.on("console-message", (event) => {
    console.log(`[page] ${event.message}`);
  });
  win.webContents.once("did-finish-load", async () => {
    if (IS_LINUX) {
      // The page records the monitor itself; show what it can choose from.
      const devices = await win.webContents.executeJavaScript(`navigator.mediaDevices.enumerateDevices()
        .then((d) => d.filter((x) => x.kind === "audioinput").map((x) => x.label))`, true).catch((e) => String(e));
      console.log("[selftest] inputs:", JSON.stringify(devices));
      console.log("[selftest] monitor:", JSON.stringify(await linux.defaultMonitor()));
      console.log("[selftest] spotify:", JSON.stringify(await spotify.readTrack()));
      return;
    }
    try {
      const result = await win.webContents.executeJavaScript(`(async () => { try {
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        s.getVideoTracks().forEach((t) => t.stop());
        const tracks = s.getAudioTracks();
        if (!tracks.length) return { audioTracks: 0 };
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        ctx.createMediaStreamSource(new MediaStream(tracks)).connect(an);
        const buf = new Float32Array(an.fftSize);
        let peak = 0;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 100));
          an.getFloatTimeDomainData(buf);
          for (const v of buf) peak = Math.max(peak, Math.abs(v));
        }
        tracks.forEach((t) => t.stop());
        ctx.close();
        return { audioTracks: tracks.length, label: tracks[0].label, peak };
      } catch (e) { return { error: e.name + ": " + e.message }; } })()`, true);
      console.log("[selftest] audio:", JSON.stringify(result));
    } catch (err) {
      console.log("[selftest] audio failed:", err?.message ?? String(err));
    }
    console.log("[selftest] spotify:", JSON.stringify(await spotify.readTrack()));
  });
}

// Stay in the menu bar when the window is closed.
app.on("window-all-closed", () => {});
