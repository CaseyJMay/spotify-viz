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
  onCommand(callback) {
    const handler = (_event, command) => callback(command);
    ipcRenderer.on("command", handler);
    return () => ipcRenderer.removeListener("command", handler);
  },
});
