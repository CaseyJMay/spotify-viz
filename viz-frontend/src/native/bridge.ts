// Contract between the web app and the VizJam desktop shell (desktop/preload.cjs).
// In a normal browser `window.vizjam` is undefined and the app falls back to
// tab sharing + screen-read metadata.

export interface NativeTrack {
  state: "playing" | "paused" | "stopped" | "not-running";
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  /** Seconds into the track. */
  position?: number;
  /** Track length in seconds. */
  duration?: number;
  /** Set when Spotify can't be read, e.g. the user declined the macOS prompt. */
  error?: "not-authorized" | "unavailable";
}

export type NativeControl = "playpause" | "next" | "previous";

export interface DesktopPrefs {
  openWhenMusicStarts: boolean;
  /** null when the app isn't installed (development runs can't be login items). */
  openAtLogin: boolean | null;
}

/** Commands sent from the app menu to the page. */
export type DesktopCommand = "open-settings";

export interface VizJamBridge {
  platform: string;
  /** Debug flags from VIZJAM_DEBUG (desktop only). */
  debug?: string[];
  onTrack(callback: (track: NativeTrack) => void): () => void;
  control(action: NativeControl): Promise<void>;
  /** macOS: "granted" | "denied" | "not-determined" | "restricted" | "unknown". */
  getPermissions(): Promise<{ screen?: string }>;
  openPermissionSettings(which: "screen" | "automation"): Promise<void>;
  relaunch(): Promise<void>;
  /** Clears VizJam's Screen Recording entry and reopens, so macOS asks again. */
  resetPermissions(): Promise<void>;
  // Added in 0.3; optional so a newer page still works in an older shell.
  getPrefs?(): Promise<DesktopPrefs>;
  setPrefs?(patch: Partial<DesktopPrefs>): Promise<DesktopPrefs>;
  onCommand?(callback: (command: DesktopCommand) => void): () => void;
  // Linux (0.4+): the default output changed (headphones, HDMI…).
  onAudioSourceChange?(callback: (sink: string) => void): () => void;
  /** The window was shown, hidden (closed to the menu bar) or minimised. */
  onWindowVisible?(callback: (visible: boolean) => void): () => void;
  // 0.6+: companion screens (the Car Thing) connected through the local link.
  link?: {
    onActive(callback: (active: boolean) => void): () => void;
    publish(frame: unknown): void;
  };
}

declare global {
  interface Window {
    vizjam?: VizJamBridge;
  }
}

export function getBridge(): VizJamBridge | null {
  return typeof window !== "undefined" && window.vizjam ? window.vizjam : null;
}

export const isDesktopApp = (): boolean => getBridge() !== null;

/** Which computer the desktop app runs on, for wording ("your Mac"). */
export const desktopPlatform = (): "mac" | "windows" | "linux" | null => {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.platform === "linux" ? "linux" : bridge.platform === "win32" ? "windows" : "mac";
};
