import React, { useEffect, useRef, useState } from "react";
import { CaptureStatus } from "../hooks/useAudioCapture";
import "./AudioCapturePrompt.css";

interface AudioCapturePromptProps {
  status: CaptureStatus;
  error: string | null;
  presentationReady: boolean;
  onStart: () => void;
}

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
        <span className="onboarding__grain" />
      </div>

      <main className="onboarding__content">
        <div className="onboarding__portal" aria-hidden="true">
          <span className="onboarding__ring onboarding__ring--outer" />
          <span className="onboarding__ring onboarding__ring--inner" />
          <span className="onboarding__mark-glow" />
          <img className="onboarding__mark" src="/vizjam-waveform-mark.svg" alt="" />
        </div>

        {connected ? (
          <div className="onboarding__connected-copy" role="status">
            <span className="onboarding__connected-dot" />
            <span>{presentationReady ? "Canvas ready" : "Preparing your canvas"}</span>
          </div>
        ) : (
          <div className="onboarding__intro">
            <p className="onboarding__eyebrow">Live audio-reactive visuals</p>
            <h1 id="onboarding-title">Turn your music into motion.</h1>
            <p className="onboarding__lede">
              Connect a Spotify tab and watch every track become a living canvas.
            </p>

            {unsupported ? (
              <div className="onboarding__notice onboarding__notice--error">
                VizJam needs Chrome or Edge to capture audio from a shared tab.
              </div>
            ) : (
              <>
                <ol className="onboarding__steps" aria-label="Connection steps">
                  {steps.map((step, index) => (
                    <li key={step}>
                      <span>{index + 1}</span>
                      <p>{step}</p>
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
                  {requesting ? (
                    <span className="onboarding__loader" aria-hidden="true" />
                  ) : (
                    <span className="onboarding__arrow" aria-hidden="true">→</span>
                  )}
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
                  <span aria-hidden="true">◇</span>
                  Audio and artwork stay in your browser.
                </p>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
