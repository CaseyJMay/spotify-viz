// Exposes a small, fixed API to the visualizer page as `window.vizjam`.
// The page never gets Node or Electron access directly.
const { contextBridge, ipcRenderer } = require("electron");

const debugArg = process.argv.find((arg) => arg.startsWith("--vizjam-debug="));
const debug = debugArg ? debugArg.slice("--vizjam-debug=".length).split(",").filter(Boolean) : [];

contextBridge.exposeInMainWorld("vizjam", {
  platform: process.platform,
  debug,
  onTrack(callback) {
    const handler = (_event, track) => callback(track);
    ipcRenderer.on("track", handler);
    ipcRenderer.invoke("track:get").then((track) => track && callback(track));
    return () => ipcRenderer.removeListener("track", handler);
  },
  control(action) {
    return ipcRenderer.invoke("control", action);
  },
  getPermissions() {
    return ipcRenderer.invoke("permissions:get");
  },
  openPermissionSettings(which) {
    return ipcRenderer.invoke("permissions:open", which);
  },
  resetPermissions() {
    return ipcRenderer.invoke("permissions:reset");
  },
  relaunch() {
    return ipcRenderer.invoke("app:relaunch");
  },
  getPrefs() {
    return ipcRenderer.invoke("prefs:get");
  },
  setPrefs(patch) {
    return ipcRenderer.invoke("prefs:set", patch);
  },
  // Linux: the default output changed (headphones, HDMI…).
  onAudioSourceChange(callback) {
    const handler = (_event, sink) => callback(sink);
    ipcRenderer.on("audio-source", handler);
    return () => ipcRenderer.removeListener("audio-source", handler);
  },
  // The window was shown, hidden (closed to the menu bar) or minimised. The
  // window is never throttled, so the page can't tell on its own.
  onWindowVisible(callback) {
    const handler = (_event, visible) => callback(visible);
    ipcRenderer.on("window:visible", handler);
    ipcRenderer.invoke("window:visible").then(callback);
    return () => ipcRenderer.removeListener("window:visible", handler);
  },
  // Companion screens (the Car Thing): publish beat data while one is connected.
  link: {
    onActive(callback) {
      const handler = (_event, active) => callback(active);
      ipcRenderer.on("link:active", handler);
      ipcRenderer.invoke("link:active").then(callback);
      return () => ipcRenderer.removeListener("link:active", handler);
    },
    publish(frame) {
      ipcRenderer.send("link:frame", frame);
    },
  },
  // Watch on another screen (0.5.3+): the server for TVs and tablets on the
  // home network, and the analysis it relays while one is watching.
  screen: {
    status() {
      return ipcRenderer.invoke("screen:status");
    },
    setOn(on) {
      return ipcRenderer.invoke("screen:set", on);
    },
    onStatus(callback) {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on("screen:status", handler);
      return () => ipcRenderer.removeListener("screen:status", handler);
    },
    onWatching(callback) {
      const handler = (_event, watching) => callback(watching);
      ipcRenderer.on("screen:watching", handler);
      ipcRenderer.invoke("screen:status").then((status) => callback(status.viewers > 0));
      return () => ipcRenderer.removeListener("screen:watching", handler);
    },
    publish(batch) {
      ipcRenderer.send("screen:feed", batch);
    },
    setSound(on) {
      return ipcRenderer.invoke("screen:sound", on);
    },
    setLook(look) {
      ipcRenderer.send("screen:look", look);
    },
  },
  // Live video for the TV: requests from the app, and the page's replies.
  cast: {
    onRequest(callback) {
      const handler = (_event, request) => callback(request);
      ipcRenderer.on("cast:request", handler);
      return () => ipcRenderer.removeListener("cast:request", handler);
    },
    offer(id, sdp) {
      ipcRenderer.send("cast:offer", id, sdp);
    },
    state(id, state) {
      ipcRenderer.send("cast:state", id, state);
    },
    key(name) {
      ipcRenderer.send("cast:key", name);
    },
  },
  // One-click TVs (0.5.3+): LG webOS TVs found on the network.
  tv: {
    list() {
      return ipcRenderer.invoke("tv:list");
    },
    refresh() {
      return ipcRenderer.invoke("tv:refresh");
    },
    show(id) {
      return ipcRenderer.invoke("tv:show", id);
    },
    stop(id) {
      return ipcRenderer.invoke("tv:stop", id);
    },
    forget(id) {
      return ipcRenderer.invoke("tv:forget", id);
    },
    onChange(callback) {
      const handler = (_event, tvs) => callback(tvs);
      ipcRenderer.on("tv:changed", handler);
      return () => ipcRenderer.removeListener("tv:changed", handler);
    },
  },
  onCommand(callback) {
    const handler = (_event, command) => callback(command);
    ipcRenderer.on("command", handler);
    return () => ipcRenderer.removeListener("command", handler);
  },
});
