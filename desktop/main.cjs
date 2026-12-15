// VizJam desktop app (macOS).
//
// - Serves the existing visualizer (viz-frontend/build) from vizjam://app.
// - Answers the page's getDisplayMedia() call with the Mac's own audio
//   (loopback), so there is no share picker. macOS asks once for permission.
// - Polls the Spotify desktop app for the current track and relays it to the
//   page; play/pause/next go back the same way.
// - Lives in the menu bar and can open itself when music starts.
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
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const spotify = require("./spotify.cjs");
const updates = require("./updates.cjs");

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

if (!app.requestSingleInstanceLock()) app.quit();

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const defaults = { openWhenMusicStarts: true, bounds: null, skippedVersion: null };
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
    titleBarStyle: "hiddenInset",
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

  win.once("ready-to-show", () => win.show());
  win.on("resize", rememberBounds);
  win.on("move", rememberBounds);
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

function showWindow({ fullscreen } = {}) {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (fullscreen !== undefined) win.setFullScreen(fullscreen);
}

// ---------- audio: loopback instead of the share picker ----------
function setUpAudio() {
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
        // A screen source is required alongside loopback audio; the page stops
        // the video track immediately and only keeps the audio.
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
  if (startedPlaying && settings.openWhenMusicStarts && (!win || !win.isVisible())) {
    showWindow();
  }
  if (startedPlaying || changedSong || track.state !== "playing") updateTrayMenu();

  pollTimer = setTimeout(poll, track.state === "playing" ? POLL_MS : IDLE_POLL_MS);
}

ipcMain.handle("track:get", () => lastTrack);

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
    detail:
      `You have ${app.getVersion()}. Download the new version, then drag it into ` +
      "Applications to replace this one. Your settings are kept.",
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

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "VizJam",
        submenu: [
          { role: "about", label: "About VizJam" },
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
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit", label: "Quit VizJam" },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [{ role: "togglefullscreen" }, ...devItems],
      },
      {
        label: "Playback",
        submenu: [
          { label: "Play/Pause", accelerator: "Space", registerAccelerator: false, click: () => spotify.control("playpause").catch(() => {}) },
          { label: "Next Track", accelerator: "CommandOrControl+Right", click: () => spotify.control("next").catch(() => {}) },
          { label: "Previous Track", accelerator: "CommandOrControl+Left", click: () => spotify.control("previous").catch(() => {}) },
        ],
      },
      { role: "windowMenu" },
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
  const { execFileSync } = require("node:child_process");
  try {
    execFileSync("tccutil", ["reset", "ScreenCapture", "app.vizjam.desktop"], { timeout: 5000 });
  } catch (err) {
    console.error("Permission reset failed:", err?.message ?? err);
  }
  app.relaunch();
  quitting = true;
  app.exit(0);
});
function currentPrefs() {
  return {
    openWhenMusicStarts: settings.openWhenMusicStarts,
    openAtLogin: app.isPackaged ? app.getLoginItemSettings().openAtLogin : null,
  };
}
ipcMain.handle("prefs:get", () => currentPrefs());
ipcMain.handle("prefs:set", (_event, patch) => {
  if (patch && typeof patch.openWhenMusicStarts === "boolean") {
    settings.openWhenMusicStarts = patch.openWhenMusicStarts;
    saveSettings();
  }
  if (patch && typeof patch.openAtLogin === "boolean" && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: patch.openAtLogin });
  }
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
function updateTrayMenu() {
  if (!tray) return;
  const t = lastTrack;
  const nowPlaying =
    t.error === "not-authorized"
      ? "Allow VizJam to control Spotify in System Settings"
      : t.error === "unavailable"
        ? "Spotify isn't installed"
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
          checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
        },
      ]
    : [];

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: nowPlaying, enabled: false },
      ...(availableUpdate
        ? [{ label: `Download VizJam ${availableUpdate.version}…`, click: () => promptForUpdate(availableUpdate) }]
        : []),
      { type: "separator" },
      { label: "Show Visualizer", accelerator: "CommandOrControl+Shift+V", click: () => showWindow() },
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
        },
      },
      ...loginItem,
      { type: "separator" },
      { label: "Quit VizJam", accelerator: "CommandOrControl+Q", click: () => app.quit() },
    ])
  );
  tray.setToolTip(t.title ? `VizJam — ${t.title}` : "VizJam");
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", "trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  updateTrayMenu();
}

// ---------- app lifecycle ----------
app.on("second-instance", () => showWindow());
app.on("activate", () => showWindow()); // dock icon click
app.on("before-quit", () => {
  quitting = true;
});

app.whenReady().then(() => {
  loadSettings();
  app.setAboutPanelOptions({
    applicationName: "VizJam",
    applicationVersion: app.getVersion(),
    copyright: "Live audio-reactive visuals for Spotify",
    website: "https://vizjam.app",
  });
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
