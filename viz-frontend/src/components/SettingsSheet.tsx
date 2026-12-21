import React, { useEffect, useRef, useState } from "react";
import { Config } from "../types";
import { DEFAULT_VISUALIZER, VISUALIZERS } from "../visualizers";
import { BACKGROUNDS, DEFAULT_BACKGROUND } from "../backgrounds";
import { copyDiagnosticReport, downloadDiagnosticCaptures } from "../diagnostics";
import { getBridge, DesktopPrefs, ScreenStatus } from "../native/bridge";
import { ATMOSPHERE_LABELS, VISUAL_LABELS } from "./labels";
import "./SettingsSheet.css";

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  config: Config;
  onConfigChange: (updates: Partial<Config>) => void;
  funMode: boolean;
  onToggleFunMode: () => void;
}

const Switch: React.FC<{
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, hint, checked, onChange }) => (
  // The whole row toggles, not just the small switch.
  <div className="sheet-row" onClick={() => onChange(!checked)}>
    <div className="sheet-row__text">
      <span className="sheet-row__label">{label}</span>
      {hint && <span className="sheet-row__hint">{hint}</span>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={"sheet-switch ag-focus" + (checked ? " sheet-switch--on" : "")}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
    >
      <span className="sheet-switch__knob" />
    </button>
  </div>
);

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  onClose,
  config,
  onConfigChange,
  funMode,
  onToggleFunMode,
}) => {
  const bridge = getBridge();
  const sheetRef = useRef<HTMLElement>(null);
  const [prefs, setPrefs] = useState<DesktopPrefs | null>(null);
  const [diagnostics, setDiagnostics] = useState("Copy diagnostic report");
  const [captures, setCaptures] = useState("Download screen captures");
  const [screen, setScreen] = useState<ScreenStatus | null>(null);
  const [screenBusy, setScreenBusy] = useState(false);

  // Watch on another screen: current state, kept live while the sheet is open
  // (a TV connecting or leaving updates the line under the address).
  useEffect(() => {
    if (!open || !bridge?.screen) return;
    bridge.screen.status().then(setScreen).catch(() => {});
    return bridge.screen.onStatus(setScreen);
  }, [open, bridge]);

  const setScreenOn = (on: boolean) => {
    if (!bridge?.screen || screenBusy) return;
    setScreenBusy(true);
    setScreen((current) => (current ? { ...current, on } : current));
    bridge.screen
      .setOn(on)
      .then(setScreen)
      .catch(() => {})
      .finally(() => setScreenBusy(false));
  };

  // Load desktop preferences each time the sheet opens (the menu bar can change them too).
  useEffect(() => {
    if (!open || !bridge?.getPrefs) return;
    bridge.getPrefs().then(setPrefs).catch(() => {});
  }, [open, bridge]);

  // Esc closes; focus moves into the sheet when it opens.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    const focusTimer = window.setTimeout(() => {
      sheetRef.current?.querySelector<HTMLElement>("[aria-pressed='true'], button")?.focus();
    }, 60);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(focusTimer);
    };
  }, [open, onClose]);

  const setPref = (patch: Partial<DesktopPrefs>) => {
    if (!bridge?.setPrefs) return;
    setPrefs((current) => (current ? { ...current, ...patch } : current));
    bridge.setPrefs(patch).then(setPrefs).catch(() => {});
  };

  const activeVisual = VISUALIZERS[config.visualizer] ? config.visualizer : DEFAULT_VISUALIZER;
  const activeAtmosphere = BACKGROUNDS[config.background] ? config.background : DEFAULT_BACKGROUND;

  const flash = (set: (text: string) => void, text: string, reset: string) => {
    set(text);
    window.setTimeout(() => set(reset), 1800);
  };

  return (
    <div className={"sheet-layer" + (open ? " sheet-layer--open" : "")} aria-hidden={!open}>
      <div className="sheet-scrim" onClick={onClose} />
      <aside
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        // Keep it out of the tab order while closed.
        {...(!open ? { inert: "" } : {})}
      >
        <div className="sheet__head">
          <h2 id="sheet-title">Settings</h2>
          <button className="ag-icon-button sheet__close" onClick={onClose} aria-label="Close settings">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {/* Only the body scrolls, so the title and close button stay put. */}
        <div className="sheet__body">
        <section className="sheet__section">
          <h3>Visual</h3>
          <div className="sheet-styles">
            {Object.entries(VISUALIZERS).map(([id, viz]) => {
              const label = VISUAL_LABELS[id];
              const selected = id === activeVisual;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  title={viz.description}
                  className={"sheet-style ag-focus" + (selected ? " sheet-style--selected" : "")}
                  onClick={() => onConfigChange({ visualizer: id })}
                >
                  <svg viewBox="0 0 100 44" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                    <path d={label?.glyph ?? "M8 24h84"} />
                  </svg>
                  <span>{label?.name ?? viz.name}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="sheet__section">
          <h3>Atmosphere</h3>
          <div className="sheet-segments">
            {Object.entries(BACKGROUNDS).map(([id, background]) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === activeAtmosphere}
                title={background.description}
                className={"sheet-segment ag-focus" + (id === activeAtmosphere ? " sheet-segment--selected" : "")}
                onClick={() => onConfigChange({ background: id })}
              >
                {ATMOSPHERE_LABELS[id] ?? background.name}
              </button>
            ))}
          </div>
        </section>

        <section className="sheet__section sheet__section--rows">
          <h3>Effects</h3>
          <Switch
            label="Light rings"
            hint="Rings of light travel out on the beat"
            checked={config.ripples}
            onChange={(ripples) => onConfigChange({ ripples })}
          />
          <Switch
            label="Vinyl"
            hint="The artwork spins as a record"
            checked={config.vinyl}
            onChange={(vinyl) => onConfigChange({ vinyl })}
          />
          <Switch
            label="Color wave"
            hint="Black and white, with color breathing out on the bass"
            checked={config.colorWave !== "off"}
            onChange={(on) => onConfigChange({ colorWave: on ? "restore" : "off" })}
          />
          {config.colorWave !== "off" && (
            <div className="sheet-segments sheet-segments--inset" role="radiogroup" aria-label="Color wave look">
              {(
                [
                  ["restore", "Original colors"],
                  ["prism", "Prism"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={config.colorWave === id}
                  className={"sheet-segment ag-focus" + (config.colorWave === id ? " sheet-segment--selected" : "")}
                  onClick={() => onConfigChange({ colorWave: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <Switch
            label="Bass pulse"
            hint="The artwork breathes with every hit"
            checked={config.bassThump}
            onChange={(bassThump) => onConfigChange({ bassThump })}
          />
          <Switch
            label="Fun Mode"
            hint="Playful reactions to drops and builds"
            checked={funMode}
            onChange={onToggleFunMode}
          />
        </section>

        {screen && (
          <section className="sheet__section sheet__section--rows sheet__section--divided">
            <h3>Other screens</h3>
            <Switch
              label="Show on a TV or tablet"
              hint="Any screen on your Wi-Fi with a web browser"
              checked={screen.on}
              onChange={setScreenOn}
            />
            {screen.on && screen.addresses[0] && (
              <div className="sheet-screen">
                <span className="sheet-screen__lead">In the TV's web browser, go to</span>
                <span className="sheet-screen__address">{screen.addresses[0]}</span>
                <span className={"sheet-screen__status" + (screen.viewers > 0 ? " sheet-screen__status--live" : "")}>
                  {screen.viewers > 0
                    ? `Showing on ${screen.viewers} ${screen.viewers === 1 ? "screen" : "screens"}`
                    : "Waiting for a screen to connect"}
                </span>
              </div>
            )}
            {screen.on && !screen.addresses[0] && (
              <p className="sheet-screen__note">Connect this computer to Wi-Fi to share it.</p>
            )}
            {screen.error && (
              <p className="sheet-screen__note">
                {screen.error === "busy"
                  ? "Another app is using VizJam's network port. Quit it and try again."
                  : "Couldn't share on the network. Try turning it off and on."}
              </p>
            )}
          </section>
        )}

        {prefs && (
          <section className="sheet__section sheet__section--rows sheet__section--divided">
            <h3>App</h3>
            <Switch
              label="Open when music starts"
              hint="Comes forward when Spotify starts playing"
              checked={prefs.openWhenMusicStarts}
              onChange={(openWhenMusicStarts) => setPref({ openWhenMusicStarts })}
            />
            {prefs.openAtLogin !== null && (
              <Switch
                label="Open at login"
                hint="Waits quietly until music plays"
                checked={prefs.openAtLogin}
                onChange={(openAtLogin) => setPref({ openAtLogin })}
              />
            )}
          </section>
        )}

        <footer className="sheet__foot">
          <button
            type="button"
            className="sheet-quiet ag-focus"
            onClick={() =>
              copyDiagnosticReport()
                .then(() => flash(setDiagnostics, "Copied", "Copy diagnostic report"))
                .catch(() => flash(setDiagnostics, "Couldn't copy", "Copy diagnostic report"))
            }
          >
            {diagnostics}
          </button>
          {!bridge && (
            <button
              type="button"
              className="sheet-quiet ag-focus"
              onClick={() => {
                const count = downloadDiagnosticCaptures();
                flash(setCaptures, count > 0 ? `Downloaded ${count}` : "No captures yet", "Download screen captures");
              }}
            >
              {captures}
            </button>
          )}
        </footer>
        </div>
      </aside>
    </div>
  );
};
