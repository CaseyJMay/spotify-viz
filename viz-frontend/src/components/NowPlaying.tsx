import React, { useEffect, useState } from "react";
import { Song } from "../types";
import { HaloMark } from "./HaloMark";
import "./NowPlaying.css";

interface Transport {
  isPlaying: boolean;
  onPlayPause: () => void;
  onNext: () => void;
  onBack: () => void;
}

interface NowPlayingProps {
  song: Song;
  showTrack: boolean;
  /** Where the track info comes from ("Spotify"), for the small live label. */
  sourceLabel: string;
  transport: Transport | null;
  chromeVisible: boolean;
  desktop: boolean;
  visualName: string;
  /** Changes whenever the visual style changes, to flash its name. */
  visualKey: string;
  onNextVisual: () => void;
  onOpenSettings: () => void;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const Icon = {
  visual: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  ),
  enterFull: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  ),
  exitFull: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
  ),
  previous: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6l-8 6 8 6V6zM6 6v12" />
    </svg>
  ),
  next: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 6l8 6-8 6V6zM18 6v12" />
    </svg>
  ),
  pause: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <path d="M9 6v12M15 6v12" />
    </svg>
  ),
  play: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a.6.6 0 0 0 .9.5l10.2-6.5a.6.6 0 0 0 0-1L8.9 5a.6.6 0 0 0-.9.5z" />
    </svg>
  ),
};

function useFullscreen() {
  const [isFull, setIsFull] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const onChange = () => setIsFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => {});
  };
  return { isFull, toggle };
}

export const NowPlaying: React.FC<NowPlayingProps> = ({
  song,
  showTrack,
  sourceLabel,
  transport,
  chromeVisible,
  desktop,
  visualName,
  visualKey,
  onNextVisual,
  onOpenSettings,
}) => {
  const { isFull, toggle: toggleFullscreen } = useFullscreen();

  // Flash the style's name when it changes (not on first load).
  const [toast, setToast] = useState<string | null>(null);
  const firstKeyRef = React.useRef(visualKey);
  useEffect(() => {
    if (visualKey === firstKeyRef.current) return;
    firstKeyRef.current = "";
    setToast(visualName);
    const timer = window.setTimeout(() => setToast(null), 1600);
    return () => window.clearTimeout(timer);
  }, [visualKey, visualName]);

  const hasProgress = song.progress >= 0;
  const duration = song.duration ?? 0;
  const playing = transport ? transport.isPlaying : song.is_playing;
  const subtitle = [song.artists, song.album].filter(Boolean).join(" · ");

  return (
    <div className={"now-playing" + (chromeVisible ? "" : " now-playing--idle") + (desktop ? " now-playing--desktop" : "")}>
      <header className="np-top np-chrome">
        <div className="np-brand">
          <HaloMark size={22} strokeWidth={2.6} />
          <span>vizjam</span>
        </div>
        <div className="np-actions">
          <button className="ag-icon-button" onClick={onNextVisual} aria-label={`Next visual style (now ${visualName})`} title="Next visual style  V">
            {Icon.visual}
          </button>
          <button className="ag-icon-button" onClick={onOpenSettings} aria-label="Settings" title="Settings">
            {Icon.settings}
          </button>
          <button
            className="ag-icon-button"
            onClick={toggleFullscreen}
            aria-label={isFull ? "Exit full screen" : "Enter full screen"}
            title={isFull ? "Exit full screen  F" : "Full screen  F"}
          >
            {isFull ? Icon.exitFull : Icon.enterFull}
          </button>
        </div>
      </header>

      <div className={"np-toast" + (toast ? " np-toast--visible" : "")} role="status" aria-live="polite">
        {toast}
      </div>

      {showTrack && (
        <footer className="np-bottom">
          <div className="np-row">
            <div className="np-track" key={song.title + song.artists}>
              <span className="np-rule" aria-hidden="true" />
              <div className="np-text">
                <div className={"np-live" + (playing ? "" : " np-live--paused")}>
                  <span className="np-live__eq" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="np-live__state">{playing ? "Now playing" : "Paused"}</span>
                  <span className="np-live__dot" aria-hidden="true" />
                  <span className="np-live__source">{sourceLabel}</span>
                </div>
                <h1 className="np-title" title={song.title}>{song.title}</h1>
                {subtitle && (
                  <p className="np-subtitle" title={subtitle}>
                    {song.artists && <span className="np-artist">{song.artists}</span>}
                    {song.artists && song.album && <span className="np-sep" aria-hidden="true" />}
                    {song.album && <span className="np-album">{song.album}</span>}
                  </p>
                )}
              </div>
            </div>

            {transport && (
              <div className="np-transport np-chrome">
                <button className="np-transport__skip ag-focus" onClick={transport.onBack} aria-label="Previous track">
                  {Icon.previous}
                </button>
                <button
                  className="np-transport__main ag-focus"
                  onClick={transport.onPlayPause}
                  aria-label={transport.isPlaying ? "Pause" : "Play"}
                >
                  {transport.isPlaying ? Icon.pause : Icon.play}
                </button>
                <button className="np-transport__skip ag-focus" onClick={transport.onNext} aria-label="Next track">
                  {Icon.next}
                </button>
              </div>
            )}
          </div>

          {hasProgress && (
            <div className={"np-progress" + (playing ? "" : " np-progress--paused")}>
              {duration > 0 && <span className="np-progress__time np-chrome">{formatTime(song.progress * duration)}</span>}
              <div
                className="np-progress__track"
                role="progressbar"
                aria-label="Track progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(song.progress * 100)}
              >
                <div className="np-progress__fill" style={{ transform: `scaleX(${Math.min(1, song.progress)})` }} />
                <div className="np-progress__head" style={{ left: `${Math.min(100, song.progress * 100)}%` }} />
              </div>
              {duration > 0 && (
                <span className="np-progress__time np-progress__time--end np-chrome">
                  -{formatTime(Math.max(0, duration - song.progress * duration))}
                </span>
              )}
            </div>
          )}
        </footer>
      )}
    </div>
  );
};
