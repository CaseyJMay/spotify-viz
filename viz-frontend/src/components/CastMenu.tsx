import React, { useCallback, useEffect, useRef, useState } from "react";
import { desktopPlatform, getBridge, ScreenStatus, Tv } from "../native/bridge";
import "./CastMenu.css";

// The cast button in the top bar: TVs VizJam can open itself on (one click
// after the first "Allow" on the TV), and the address for any other screen.

const CastIcon: React.FC<{ live: boolean }> = ({ live }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="M3.5 8.5V6.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-5" />
    <path d="M3.5 12.5a7 7 0 0 1 7 7" />
    <path d="M3.5 16a3.5 3.5 0 0 1 3.5 3.5" />
    <circle cx="4" cy="19.5" r="0.6" fill="currentColor" />
    {live && <rect x="7" y="8" width="10" height="7.5" rx="1" fill="currentColor" stroke="none" opacity="0.9" />}
  </svg>
);

function describe(tv: Tv): { line: string; live?: boolean; waiting?: boolean } {
  switch (tv.state) {
    case "pairing":
      return { line: "Choose Allow on your TV", waiting: true };
    case "opening":
      return { line: "Opening VizJam…", waiting: true };
    case "showing":
      return { line: "Showing", live: true };
    case "error":
      return {
        line:
          tv.error === "declined"
            ? "Not allowed on the TV. Try again and choose Allow."
            : tv.error === "offline" || tv.error === "timeout"
              ? "Couldn't reach it. Is the TV on?"
              : tv.error === "slow"
                ? "The TV didn't open VizJam. Try again."
                : tv.error === "network"
                  ? "Connect this computer to Wi-Fi."
                  : tv.error === "busy"
                    ? "Another app is using VizJam's network port."
                    : "Something went wrong. Try again.",
      };
    default:
      return { line: tv.online ? (tv.paired ? "Ready" : "First time: the TV will ask to allow VizJam") : "Off or asleep" };
  }
}

export const CastMenu: React.FC = () => {
  const bridge = getBridge();
  const tvApi = bridge?.tv;
  const screenApi = bridge?.screen;
  const [open, setOpen] = useState(false);
  const [tvs, setTvs] = useState<Tv[]>([]);
  const [searching, setSearching] = useState(false);
  const [screen, setScreen] = useState<ScreenStatus | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!tvApi) return;
    tvApi.list().then(setTvs).catch(() => {});
    return tvApi.onChange(setTvs);
  }, [tvApi]);

  useEffect(() => {
    if (!screenApi) return;
    screenApi.status().then(setScreen).catch(() => {});
    return screenApi.onStatus(setScreen);
  }, [screenApi]);

  const search = useCallback(() => {
    if (!tvApi) return;
    setSearching(true);
    tvApi
      .refresh()
      .then(setTvs)
      .catch(() => {})
      .finally(() => setSearching(false));
  }, [tvApi]);

  // Look again each time the menu opens, and every 10 s while it's open.
  useEffect(() => {
    if (!open) return;
    search();
    const timer = window.setInterval(search, 10000);
    return () => window.clearInterval(timer);
  }, [open, search]);

  // Close on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!tvApi || !screenApi) return null;

  const showing = tvs.some((tv) => tv.state === "showing") || (screen?.viewers ?? 0) > 0;
  const soundOn = Boolean(screen?.sound);
  const mac = desktopPlatform() === "mac";
  const soundHint = !soundOn
    ? mac
      ? "Mutes this Mac while the TV plays"
      : "Plays on both; turn this computer's speakers down"
    : screen?.playing
      ? "Playing on the TV"
      : "Starts when VizJam is on the TV";
  const address = screen?.on ? screen.addresses[0] : undefined;

  return (
    <div className="cast" ref={rootRef}>
      <button
        type="button"
        className={"ag-icon-button" + (showing ? " cast__button--live" : "")}
        onClick={() => setOpen((v) => !v)}
        aria-label={showing ? "Showing on a TV" : "Show on a TV"}
        aria-expanded={open}
        title={showing ? "Showing on a TV" : "Show on a TV"}
      >
        <CastIcon live={showing} />
      </button>

      <div className={"cast__panel" + (open ? " cast__panel--open" : "")} role="dialog" aria-label="Show on a TV" aria-hidden={!open}>
        <div className="cast__head">
          <h2>Show on a TV</h2>
          {searching && <span className="cast__searching" aria-label="Looking for TVs" />}
        </div>

        {tvs.length > 0 ? (
          <ul className="cast__list">
            {tvs.map((tv) => {
              const { line, live, waiting } = describe(tv);
              const busy = tv.state === "pairing" || tv.state === "opening";
              return (
                <li key={tv.id} className={"cast-tv" + (tv.online || tv.state === "showing" ? "" : " cast-tv--off")}>
                  <span className="cast-tv__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                      <rect x="3" y="5" width="18" height="12" rx="1.5" />
                      <path d="M9 20h6" />
                    </svg>
                  </span>
                  <span className="cast-tv__text">
                    <span className="cast-tv__name">{tv.name}</span>
                    <span
                      className={
                        "cast-tv__line" + (live ? " cast-tv__line--live" : "") + (waiting ? " cast-tv__line--waiting" : "")
                      }
                    >
                      {line}
                    </span>
                  </span>
                  {tv.state === "showing" ? (
                    <button type="button" className="cast-tv__action ag-focus" onClick={() => tvApi.stop(tv.id)}>
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cast-tv__action cast-tv__action--primary ag-focus"
                      disabled={busy}
                      onClick={() => tvApi.show(tv.id)}
                    >
                      {tv.state === "error" ? "Try again" : "Show"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="cast__empty">
            {searching ? "Looking for TVs on your Wi-Fi…" : "No TVs found. VizJam finds LG TVs on your Wi-Fi when they're on."}
          </p>
        )}

        {screenApi.setSound && (
          <div className="cast__other">
            <div className="cast__other-row">
              <span className="cast__other-text">
                <span className="cast__other-label">Sound on the TV</span>
                <span className="cast__other-hint">{soundHint}</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={soundOn}
                aria-label="Sound on the TV"
                className={"sheet-switch ag-focus" + (soundOn ? " sheet-switch--on" : "")}
                onClick={() => screenApi.setSound!(!soundOn).then(setScreen)}
              >
                <span className="sheet-switch__knob" />
              </button>
            </div>
          </div>
        )}

        <div className="cast__other">
          <div className="cast__other-row">
            <span className="cast__other-text">
              <span className="cast__other-label">Any other screen</span>
              <span className="cast__other-hint">Open VizJam in its web browser</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(screen?.on)}
              aria-label="Share with other screens"
              className={"sheet-switch ag-focus" + (screen?.on ? " sheet-switch--on" : "")}
              onClick={() => screenApi.setOn(!screen?.on).then(setScreen)}
            >
              <span className="sheet-switch__knob" />
            </button>
          </div>
          {address && <span className="cast__address">{address}</span>}
        </div>
      </div>
    </div>
  );
};
