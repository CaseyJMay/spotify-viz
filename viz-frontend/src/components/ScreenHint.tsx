import React, { useEffect, useState } from "react";
import { sceneScale } from "../canvas/sceneScale";
import "./ScreenHint.css";

/**
 * On a TV: once connected, a quiet line says what the remote does, then fades.
 * It comes back for a few seconds whenever a remote key is pressed.
 */
export const ScreenHint: React.FC<{ connected: boolean }> = ({ connected }) => {
  const [visible, setVisible] = useState(false);

  // The card grows with the screen, matching the scene (see sceneScale).
  useEffect(() => {
    const apply = () =>
      document.documentElement.style.setProperty("--screen-scale", sceneScale().toFixed(3));
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, []);

  // Keep the TV awake: TVs dim and start their screensaver when nothing
  // "plays". A wake lock where the browser has one (Chromium 84+), and a tiny
  // silent looping video for older TV browsers (LG webOS 6 is Chromium 79).
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
    const requestLock = () => {
      if (!nav.wakeLock || document.visibilityState !== "visible") return;
      nav.wakeLock.request("screen").then((l) => (lock = l), () => {});
    };
    requestLock();
    document.addEventListener("visibilitychange", requestLock);

    const video = document.createElement("video");
    video.src = "/keepawake.mp4";
    video.muted = true;
    video.loop = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("aria-hidden", "true");
    video.style.cssText = "position:fixed;width:1px;height:1px;left:0;bottom:0;opacity:0.01;pointer-events:none;";
    document.body.appendChild(video);
    const play = () => video.play().catch(() => {});
    play();
    // Autoplay can be refused until the first remote key; try again then.
    window.addEventListener("keydown", play, { once: true });
    return () => {
      document.removeEventListener("visibilitychange", requestLock);
      window.removeEventListener("keydown", play);
      lock?.release().catch(() => {});
      video.remove();
    };
  }, []);

  useEffect(() => {
    if (!connected) return;
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 9000);
    return () => window.clearTimeout(timer);
  }, [connected]);

  useEffect(() => {
    let timer = 0;
    const onKey = (event: KeyboardEvent) => {
      if (!/^Arrow|^Enter$/.test(event.key)) return;
      setVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVisible(false), 4000);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className={"screen-hint" + (visible && connected ? " screen-hint--visible" : "")} aria-hidden={!visible}>
      <span><kbd>◀</kbd><kbd>▶</kbd> Style</span>
      <span><kbd>▲</kbd><kbd>▼</kbd> Atmosphere</span>
      <span><kbd>OK</kbd> Full screen</span>
    </div>
  );
};
