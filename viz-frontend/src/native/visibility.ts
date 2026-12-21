// Whether anyone can see VizJam's visuals right now.
//
// The desktop app never throttles its window (so the visuals keep moving when
// another app is in front), which also means the page keeps reporting itself as
// visible while the window is closed to the menu bar or minimised. The desktop
// app therefore tells the page itself, and drawing pauses until it's shown again.
// A companion screen (the Car Thing) still needs the audio analysed, so that
// keeps running while one is connected.
import { getBridge } from "./bridge";

type Listener = () => void;

const listeners = new Set<Listener>();
let windowVisible = true;
let linkActive = false;
let screenWatching = false;
let started = false;

function notify(): void {
  listeners.forEach((listener) => listener());
}

function start(): void {
  if (started) return;
  started = true;
  document.addEventListener("visibilitychange", notify);
  const bridge = getBridge();
  bridge?.onWindowVisible?.((visible) => {
    if (visible === windowVisible) return;
    windowVisible = visible;
    notify();
  });
  bridge?.link?.onActive((active) => {
    if (active === linkActive) return;
    linkActive = active;
    notify();
  });
  bridge?.screen?.onWatching((watching) => {
    if (watching === screenWatching) return;
    screenWatching = watching;
    notify();
  });
}

/** The window can't be seen: closed to the menu bar, minimised, or a background tab. */
export function windowHidden(): boolean {
  start();
  return document.hidden || !windowVisible;
}

/** A companion screen (the Car Thing, or a TV watching) is showing the visuals. */
export function companionShowing(): boolean {
  start();
  return linkActive || screenWatching;
}

/** Calls back whenever either of the above changes. */
export function onVisibilityChange(listener: Listener): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
