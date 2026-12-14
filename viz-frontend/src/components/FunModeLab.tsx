import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  FunLabExample,
  FunLabExpectedKind,
  FunLabRating,
  FunLabTrigger,
  FunModeLabController,
} from "../hooks/useFunModeLab";
import type { CaptureStatus } from "../hooks/useAudioCapture";
import type { FunAssetKind } from "../funMode/assets";
import "./FunModeLab.css";

interface FunModeLabProps {
  lab: FunModeLabController;
  captureStatus: CaptureStatus;
  funModeEnabled: boolean;
  onEnableFunMode: () => void;
}

const EXPECTED: Array<{ kind: FunLabExpectedKind; label: string }> = [
  { kind: "bass", label: "Bass" },
  { kind: "groove", label: "Groove" },
  { kind: "fast", label: "Fast" },
  { kind: "cute", label: "Cute" },
  { kind: "none", label: "Nothing" },
];

function expectedForDetected(kind: FunAssetKind): FunLabExpectedKind {
  if (kind === "dance") return "groove";
  if (kind === "high-energy") return "fast";
  return kind;
}

function closeLab(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("__funLab");
  window.location.href = url.toString();
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));
}

const ExampleTimeline: React.FC<{ example: FunLabExample }> = ({ example }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const width = canvas.width;
    const height = canvas.height;
    context.fillStyle = "#07090f";
    context.fillRect(0, 0, width, height);

    const heatTop = 38;
    const heatHeight = height - heatTop;
    for (const frame of example.frames) {
      const x = Math.max(0, Math.min(width - 1, (frame.offsetMs / example.durationMs) * width));
      const nextWidth = Math.max(2, width / Math.max(1, example.frames.length));
      frame.bands.forEach((level, index) => {
        const strength = Math.max(0, Math.min(1, level / 65));
        const red = Math.round(40 + strength * 215);
        const green = Math.round(35 + strength * 120);
        const blue = Math.round(80 + (1 - strength) * 100);
        context.fillStyle = `rgba(${red},${green},${blue},${0.15 + strength * 0.85})`;
        const y = heatTop + (24 - index) * (heatHeight / 25);
        context.fillRect(x, y, nextWidth, heatHeight / 25 + 1);
      });
      if (frame.moment) {
        context.fillStyle = "#ffcf56";
        context.fillRect(x - 2, 0, 4, heatTop);
      }
    }

    const markerX = (example.markerOffsetMs / example.durationMs) * width;
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(markerX, 0);
    context.lineTo(markerX, height);
    context.stroke();

    if (!example.audio) return;
    let cancelled = false;
    const audioContext = new AudioContext();
    void example.audio.arrayBuffer()
      .then((buffer) => audioContext.decodeAudioData(buffer))
      .then((decoded) => {
        if (cancelled) return;
        const samples = decoded.getChannelData(0);
        context.strokeStyle = "rgba(126, 231, 255, 0.9)";
        context.lineWidth = 1;
        context.beginPath();
        for (let x = 0; x < width; x += 1) {
          const from = Math.floor((x / width) * samples.length);
          const to = Math.max(from + 1, Math.floor(((x + 1) / width) * samples.length));
          let peak = 0;
          for (let index = from; index < to; index += 1) peak = Math.max(peak, Math.abs(samples[index]));
          const y = 19 - peak * 17;
          if (x === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.stroke();
      })
      .catch(() => {})
      .finally(() => void audioContext.close());
    return () => {
      cancelled = true;
      void audioContext.close();
    };
  }, [example]);

  return <canvas className="fun-lab-timeline" ref={canvasRef} width={720} height={112} />;
};

const AudioPlayer: React.FC<{ audio: Blob | null }> = ({ audio }) => {
  const url = useMemo(() => audio ? URL.createObjectURL(audio) : "", [audio]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return audio
    ? <audio className="fun-lab-audio" controls preload="metadata" src={url} />
    : <p className="fun-lab-muted">No audio was available for this marker.</p>;
};

const TriggerCard: React.FC<{
  trigger: FunLabTrigger;
  onRate: (rating: FunLabRating, expected: FunLabExpectedKind) => void;
}> = ({ trigger, onRate }) => {
  const [expected, setExpected] = useState<FunLabExpectedKind>(expectedForDetected(trigger.moment.kind));
  return (
    <article className={"fun-lab-trigger" + (trigger.rated ? " fun-lab-trigger--rated" : "")}>
      <div>
        <strong>{trigger.moment.kind}</strong>
        <span>{trigger.moment.reason} · {trigger.moment.tempoBpm || "—"} BPM</span>
      </div>
      <select value={expected} onChange={(event) => setExpected(event.target.value as FunLabExpectedKind)} disabled={trigger.rated}>
        {EXPECTED.map(({ kind, label }) => <option value={kind} key={kind}>Expected: {label}</option>)}
      </select>
      <div className="fun-lab-rating-row">
        {(["correct", "wrong", "early", "late", "weak"] as FunLabRating[]).map((rating) => (
          <button type="button" key={rating} disabled={trigger.rated} onClick={() => onRate(rating, expected)}>{rating}</button>
        ))}
      </div>
    </article>
  );
};

const ExampleCard: React.FC<{
  example: FunLabExample;
  onDelete: () => void;
  replay: FunModeLabController["replayExample"];
}> = ({ example, onDelete, replay }) => {
  const [replayText, setReplayText] = useState("");
  const detected = example.detected
    ? `${example.detected.kind} / ${example.detected.reason}`
    : "none at marker";
  return (
    <article className="fun-lab-example">
      <header>
        <div>
          <strong>Expected: {example.expected}</strong>
          <span>{formatTime(example.createdAt)} · detected {detected}</span>
          {example.song && <span>{example.song.title} · {example.song.artists}</span>}
        </div>
        {example.rating && <span className="fun-lab-pill">{example.rating}</span>}
      </header>
      <ExampleTimeline example={example} />
      <AudioPlayer audio={example.audio} />
      <div className="fun-lab-example-actions">
        <button type="button" onClick={() => {
          const result = replay(example);
          setReplayText(result.moments.length
            ? result.moments.map(({ offsetMs, moment }) => `${(offsetMs / 1000).toFixed(1)}s ${moment.kind}`).join(", ")
            : "No isolated replay trigger");
        }}>Replay features</button>
        <button type="button" className="fun-lab-danger" onClick={onDelete}>Delete</button>
      </div>
      {replayText && <p className="fun-lab-replay-result">{replayText}</p>}
    </article>
  );
};

export const FunModeLab: React.FC<FunModeLabProps> = ({
  lab,
  captureStatus,
  funModeEnabled,
  onEnableFunMode,
}) => {
  return (
    <aside className="fun-lab" aria-label="Fun Mode training lab">
      <header className="fun-lab-header">
        <div>
          <p className="fun-lab-eyebrow">LOCAL TRAINING HARNESS</p>
          <h1>Fun Mode Lab</h1>
          <p>Audio and labels stay in this browser until you export them.</p>
        </div>
        <button type="button" className="fun-lab-close" onClick={closeLab} aria-label="Close Fun Mode Lab">×</button>
      </header>

      <section className="fun-lab-status">
        <span className={captureStatus === "capturing" && lab.audioReady ? "is-ready" : ""} />
        {captureStatus !== "capturing"
          ? "Share a tab with audio to begin"
          : lab.audioReady
            ? "Rolling 30-second audio and feature buffer is ready"
            : "Preparing audio buffer…"}
      </section>

      {!funModeEnabled && (
        <button type="button" className="fun-lab-enable" onClick={onEnableFunMode}>Enable Fun Mode analysis</button>
      )}

      <section className="fun-lab-section">
        <div className="fun-lab-section-title">
          <h2>What should happen now?</h2>
          {lab.pendingCount > 0 && <span>{lab.pendingCount} clip{lab.pendingCount === 1 ? "" : "s"} finishing…</span>}
        </div>
        <p className="fun-lab-help">Press at the musical moment. The lab saves five seconds before and after.</p>
        <div className="fun-lab-label-grid">
          {EXPECTED.map(({ kind, label }) => (
            <button type="button" key={kind} className={`fun-lab-label fun-lab-label--${kind}`} onClick={() => lab.markExpected(kind)} disabled={!funModeEnabled}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="fun-lab-section">
        <div className="fun-lab-section-title">
          <h2>Recent GIF triggers</h2>
          <span>Rate what the director did</span>
        </div>
        <div className="fun-lab-trigger-list">
          {lab.recentTriggers.length === 0 && <p className="fun-lab-empty">No triggers in this lab session yet.</p>}
          {lab.recentTriggers.map((trigger) => (
            <TriggerCard
              trigger={trigger}
              key={trigger.id}
              onRate={(rating, expected) => lab.rateTrigger(trigger, rating, expected)}
            />
          ))}
        </div>
      </section>

      <section className="fun-lab-section fun-lab-library">
        <div className="fun-lab-section-title">
          <h2>Saved examples</h2>
          <span>{lab.examples.length} local</span>
        </div>
        <div className="fun-lab-library-actions">
          <button type="button" onClick={() => void lab.exportExamples()} disabled={lab.examples.length === 0}>Export session</button>
          <button type="button" className="fun-lab-danger" disabled={lab.examples.length === 0} onClick={() => {
            if (window.confirm("Delete every locally saved Fun Mode example?")) void lab.clearExamples();
          }}>Clear all</button>
        </div>
        {lab.error && <p className="fun-lab-error">{lab.error}</p>}
        <div className="fun-lab-example-list">
          {lab.examples.length === 0 && <p className="fun-lab-empty">Your labeled clips will appear here.</p>}
          {lab.examples.map((example) => (
            <ExampleCard
              example={example}
              key={example.id}
              replay={lab.replayExample}
              onDelete={() => void lab.deleteExample(example.id)}
            />
          ))}
        </div>
      </section>
    </aside>
  );
};

