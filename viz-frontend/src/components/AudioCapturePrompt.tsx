import React, { useEffect, useRef, useState } from "react";
import { CaptureStatus } from "../hooks/useAudioCapture";
import { desktopPlatform, getBridge } from "../native/bridge";
import { HaloMark } from "./HaloMark";
import "./AudioCapturePrompt.css";

const LockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

interface AudioCapturePromptProps {
  status: CaptureStatus;
  error: string | null;
  presentationReady: boolean;
  onStart: () => void;
  /** Running inside the desktop app: system audio, no tab picker. */
  desktop?: boolean;
}

// Desktop app: explain the one-time macOS permission and take the user
// straight to the right System Settings page.
const DesktopPermission: React.FC<{ error: string | null; onRetry: () => void }> = ({
  error,
  onRetry,
}) => {
  const bridge = getBridge();
  const [screen, setScreen] = useState<string | undefined>();
  useEffect(() => {
    bridge?.getPermissions().then((p) => setScreen(p.screen)).catch(() => {});
  }, [bridge]);
  const needsSettings = screen === "denied" || screen === "restricted";
  const mac = desktopPlatform() === "mac";

  return (
    <>
      <ol className="onboarding__steps onboarding__steps--status">
        <li className="onboarding__step--current">
          <span className="onboarding__step-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2" />
            </svg>
          </span>
          <span className="onboarding__step-text">
            <span>{mac ? "Hear your Mac’s audio" : "Hear your computer’s audio"}</span>
            <small>
              {needsSettings
                ? "Turn on VizJam in Privacy & Security › Screen Recording, then reopen it."
                : error ?? (mac ? "VizJam needs permission to hear your Mac’s audio." : "VizJam couldn’t hear your computer’s audio.")}
            </small>
          </span>
          <span className="onboarding__step-status" role="status">Waiting</span>
        </li>
      </ol>
      <div className="onboarding__actions">
        {needsSettings ? (
          <>
            <button className="onboarding__button" onClick={() => bridge?.openPermissionSettings("screen")}>
              Open System Settings
            </button>
            <button className="onboarding__button onboarding__button--quiet" onClick={() => bridge?.relaunch()}>
              I’ve turned it on
            </button>
          </>
        ) : (
          <button className="onboarding__button" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
      {needsSettings && (
        <p className="onboarding__fineprint">
          Already on and VizJam still asks? macOS is remembering an older copy.{" "}
          <button className="onboarding__link" onClick={() => bridge?.resetPermissions()}>
            Reset VizJam’s permission
          </button>
        </p>
      )}
    </>
  );
};

const DOWNLOAD_URL = "https://github.com/CaseyJMay/spotify-viz/releases/latest";
const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";
const isMac = /Macintosh|Mac OS X/.test(userAgent);
const isLinux = /Linux/.test(userAgent) && !/Android|CrOS/.test(userAgent);

const steps = [
  "Open Spotify’s Now Playing view",
  "Choose the Spotify tab",
  "Turn on Share tab audio",
];

export const AudioCapturePrompt: React.FC<AudioCapturePromptProps> = ({
  status,
  error,
  presentationReady,
  onStart,
  desktop = false,
}) => {
  const [visible, setVisible] = useState(status !== "capturing");
  const [releasing, setReleasing] = useState(false);
  const releasedForSessionRef = useRef(false);
  const connected = status === "capturing";
  const unsupported = status === "unsupported";
  const requesting = status === "requesting";

  useEffect(() => {
    if (!connected) {
      releasedForSessionRef.current = false;
      setVisible(true);
      setReleasing(false);
      return;
    }
    if (releasedForSessionRef.current) {
      setVisible(false);
      return;
    }
    setVisible(true);
    setReleasing(false);

    if (!presentationReady) return;

    let hideTimer = 0;
    const releaseTimer = window.setTimeout(() => {
      releasedForSessionRef.current = true;
      setReleasing(true);
      hideTimer = window.setTimeout(() => setVisible(false), 1050);
    }, 250);

    return () => {
      window.clearTimeout(releaseTimer);
      window.clearTimeout(hideTimer);
    };
  }, [presentationReady, connected]);

  if (!visible) return null;

  return (
    <div
      className={
        "onboarding" +
        (connected ? " onboarding--connected" : "") +
        (releasing ? " onboarding--ready" : "")
      }
      role="dialog"
      aria-modal="true"
      aria-labelledby={connected ? undefined : "onboarding-title"}
      aria-label={connected ? "Spotify audio connected" : undefined}
    >
      <div className="onboarding__ambient" aria-hidden="true">
        <span className="onboarding__orb onboarding__orb--one" />
        <span className="onboarding__orb onboarding__orb--two" />
      </div>

      <main className="onboarding__content">
        <div className="onboarding__portal" aria-hidden="true">
          <span className="onboarding__ring onboarding__ring--outer" />
          <span className="onboarding__ring onboarding__ring--inner" />
          <span className="onboarding__mark-glow" />
          <HaloMark size={112} gradient glow className="onboarding__mark" />
        </div>

        {connected ? (
          <div className="onboarding__connected-copy" role="status">
            <span className="onboarding__connected-dot" />
            <span>{presentationReady ? "Listening" : "Tuning in"}</span>
          </div>
        ) : (
          <div className="onboarding__intro">
            {desktop ? (
              <>
                <h1 id="onboarding-title">
                  Let VizJam <em>listen.</em>
                </h1>
                <p className="onboarding__lede">
                  {desktopPlatform() === "mac"
                    ? "VizJam moves to whatever your Mac is playing. macOS asks for permission once. After that, just press play."
                    : desktopPlatform() === "windows"
                      ? "VizJam moves to whatever your PC is playing. There’s nothing to set up: just press play."
                      : "VizJam moves to whatever your computer is playing. There’s nothing to set up: just press play."}
                </p>
              </>
            ) : (
              <>
                <h1 id="onboarding-title">
                  Turn your music into <em>light.</em>
                </h1>
                <p className="onboarding__lede">
                  Share your Spotify tab and every song becomes a living, breathing scene.
                </p>
              </>
            )}

            {desktop ? (
              status === "error" ? (
                <DesktopPermission error={error} onRetry={onStart} />
              ) : (
                <p className="onboarding__status" role="status">
                  <span className="onboarding__loader" aria-hidden="true" />
                  {desktopPlatform() === "mac" ? "Tuning in to your Mac…" : desktopPlatform() === "windows" ? "Tuning in to your PC…" : "Tuning in…"}
                </p>
              )
            ) : unsupported ? (
              <div className="onboarding__notice onboarding__notice--error">
                VizJam needs Chrome or Edge to capture audio from a shared tab.
              </div>
            ) : (
              <>
                <ol className="onboarding__steps" aria-label="Connection steps">
                  {steps.map((step, index) => (
                    <li key={step}>
                      <span className="onboarding__step-number">{index + 1}</span>
                      <span className="onboarding__step-text">
                        <span>{step}</span>
                      </span>
                    </li>
                  ))}
                </ol>

                <button
                  className="onboarding__button"
                  onClick={onStart}
                  disabled={requesting}
                  aria-busy={requesting}
                >
                  <span>
                    {requesting
                      ? "Choose your Spotify tab"
                      : status === "error"
                        ? "Try connecting again"
                        : "Connect Spotify audio"}
                  </span>
                  {requesting && <span className="onboarding__loader" aria-hidden="true" />}
                </button>

                {requesting && (
                  <p className="onboarding__status" role="status">
                    VizJam is waiting for your selection…
                  </p>
                )}
                {error && (
                  <div className="onboarding__notice onboarding__notice--error" role="alert">
                    {error}
                  </div>
                )}
                <p className="onboarding__privacy">
                  <LockIcon />
                  Sound and artwork stay in your browser. Nothing is recorded or uploaded.
                </p>
                {(isMac || isLinux) && (
                  <a className="onboarding__desktop-cta" href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
                    <HaloMark size={18} compact />
                    <span>
                      <strong>VizJam for {isMac ? "Mac" : "Linux"}</strong> follows the Spotify app on its own. No tab to share.
                    </span>
                    <span aria-hidden="true">→</span>
                  </a>
                )}
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
