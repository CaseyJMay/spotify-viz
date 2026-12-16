import React, { useEffect, useRef, useState } from "react";
import type { FunLabExample, FunLabRating, FunLabTrigger, FunModeLabController } from "../hooks/useFunModeLab";
import type { CaptureStatus } from "../hooks/useAudioCapture";
import type { SongTake } from "../funMode/songTake";
import { FUN_ASSETS, type FunAsset } from "../funMode/assets";
import { onMusicFrame } from "../audio/live";
import { playFunGif } from "./FunMode";
import "./FunModeLab.css";

// Training Fun Mode: tap a GIF the moment the music deserves one. Each tap
// plays it (rave and all) and saves the 20 s that led up to it, so the
// detector can learn what a real drop or swell looks like.

interface FunModeLabProps {
  lab: FunModeLabController;
  captureStatus: CaptureStatus;
}

const GIFS: FunAsset[] = [...FUN_ASSETS["high-energy"], ...FUN_ASSETS.bass];
/** The first nine have number keys; the rest are a scroll away. */
const KEYED = Math.min(9, GIFS.length);

const RATINGS: Array<{ rating: FunLabRating; label: string }> = [
  { rating: "good", label: "Spot on" },
  { rating: "early", label: "Too early" },
  { rating: "late", label: "Too late" },
  { rating: "false", label: "Shouldn’t have" },
];

const SECTION_NAMES: Record<string, string> = {
  silent: "Silence",
  calm: "Calm",
  steady: "Steady",
  build: "Building",
  drop: "Drop",
  breakdown: "Breakdown",
};

function closeTraining(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("__funLab");
  url.searchParams.delete("train");
  window.location.href = url.toString();
}

function formatSongTime(ms: number | null): string {
  if (ms === null) return "";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** What the engine hears right now, a few times a second. */
function useLiveReadout() {
  const [readout, setReadout] = useState({ bpm: 0, locked: false, section: "silent", tension: 0 });
  useEffect(() => {
    let last = 0;
    return onMusicFrame((music) => {
      const now = performance.now();
      if (now - last < 250) return;
      last = now;
      setReadout({
        bpm: Math.round(music.beat.bpm),
        locked: music.beat.locked,
        section: music.section.kind,
        tension: music.section.tension,
      });
    });
  }, []);
  return readout;
}

/** Loudness and build-up tension across a saved clip, with the mark. */
const MomentTimeline: React.FC<{ example: FunLabExample }> = ({ example }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const x = (offset: number) => (offset / Math.max(1, example.durationMs)) * width;
    const line = (value: (frame: FunLabExample["frames"][number]) => number, color: string, fill?: string) => {
      ctx.beginPath();
      example.frames.forEach((frame, index) => {
        const y = height - 4 - Math.max(0, Math.min(1, value(frame))) * (height - 8);
        if (index === 0) ctx.moveTo(x(frame.offsetMs), y);
        else ctx.lineTo(x(frame.offsetMs), y);
      });
      if (fill && example.frames.length) {
        ctx.lineTo(x(example.frames[example.frames.length - 1].offsetMs), height);
        ctx.lineTo(x(example.frames[0].offsetMs), height);
        ctx.fillStyle = fill;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };
    line((frame) => frame.telemetry.energy, "", "rgba(244, 241, 236, 0.16)");
    line((frame) => frame.telemetry.tension ?? 0, "rgba(142, 155, 255, 0.95)");
    for (const frame of example.frames) {
      if (frame.moment) {
        ctx.fillStyle = "rgba(255, 217, 232, 0.9)";
        ctx.fillRect(x(frame.offsetMs) - 1, 0, 2, height);
      }
    }
    ctx.fillStyle = "rgba(158, 230, 193, 1)";
    ctx.fillRect(x(example.markerOffsetMs) - 1, 0, 2, height);
  }, [example]);
  return <canvas ref={canvasRef} className="train-timeline" width={560} height={64} />;
};

const SavedMoment: React.FC<{ example: FunLabExample; onDelete: () => void }> = ({ example, onDelete }) => {
  const rating = RATINGS.find((item) => item.rating === example.rating)?.label;
  return (
    <li className="train-saved">
      {example.gif ? <img src={example.gif} alt="" /> : <span className="train-saved-auto">auto</span>}
      <div className="train-saved-body">
        <div className="train-saved-title">
          <strong>{example.song?.title ?? "Unknown song"}</strong>
          <span>
            {formatSongTime(example.songPositionMs)}
            {example.source === "rated" ? ` · VizJam’s pick: ${rating}` : " · your pick"}
          </span>
        </div>
        <MomentTimeline example={example} />
      </div>
      <button type="button" className="train-text-button" onClick={onDelete} aria-label="Delete this moment">Delete</button>
    </li>
  );
};

function formatLength(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const TakeConfirm: React.FC<{ take: SongTake; onAnswer: (allMarked: boolean) => void }> = ({ take, onAnswer }) => (
  <div className="train-trigger train-take-confirm">
    <span className="train-trigger-label">
      Finished <em>{take.song.title}</em> · {take.marks.length === 0 ? "nothing marked" : `${take.marks.length} marked`}. Did you mark every
      moment?
    </span>
    <div className="train-trigger-buttons">
      <button type="button" className="train-chip is-primary" onClick={() => onAnswer(true)}>
        {take.marks.length === 0 ? "Yes, none in this song" : "Yes, that’s all of them"}
      </button>
      <button type="button" className="train-chip" onClick={() => onAnswer(false)}>
        Discard
      </button>
    </div>
  </div>
);

const SavedTake: React.FC<{ take: SongTake; onDelete: () => void }> = ({ take, onDelete }) => (
  <li className="train-saved train-saved-take">
    <span className="train-saved-auto">song</span>
    <div className="train-saved-body">
      <div className="train-saved-title">
        <strong>{take.song.title}</strong>
        <span>
          {take.song.artists} · {formatLength(take.durationMs)} · {take.marks.length} marked
          {take.ratings.length ? ` · ${take.ratings.length} rated` : ""} ·{" "}
          {take.confirmed === null ? "waiting for your answer" : take.exportedAt ? "exported" : "ready to export"}
        </span>
      </div>
    </div>
    <button type="button" className="train-text-button" onClick={onDelete} aria-label="Delete this song">Delete</button>
  </li>
);

const TriggerPrompt: React.FC<{ trigger: FunLabTrigger; onRate: (rating: FunLabRating) => void }> = ({ trigger, onRate }) => (
  <div className={"train-trigger" + (trigger.rated ? " is-rated" : "")}>
    <span className="train-trigger-label">
      VizJam fired on a <em>{trigger.moment.reason === "drop" ? "drop" : "release"}</em>
    </span>
    <div className="train-trigger-buttons">
      {RATINGS.map(({ rating, label }) => (
        <button
          type="button"
          key={rating}
          className={"train-chip" + (trigger.rated === rating ? " is-picked" : "")}
          disabled={trigger.rated !== null}
          onClick={() => onRate(rating)}
        >
          {label}
        </button>
      ))}
    </div>
  </div>
);

export const FunModeLab: React.FC<FunModeLabProps> = ({ lab, captureStatus }) => {
  const readout = useLiveReadout();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [flashed, setFlashed] = useState<string | null>(null);
  const listening = captureStatus === "capturing" && lab.audioReady;
  const latestTrigger = lab.recentTriggers.find((trigger) => !trigger.rated) ?? null;
  const awaitingTake = lab.takes.find((take) => take.confirmed === null) ?? null;
  const confirmedTakes = lab.takes.filter((take) => take.confirmed);
  const unexported = confirmedTakes.filter((take) => !take.exportedAt).length;

  const mark = (gif: string) => {
    if (!listening) return;
    lab.markMoment(gif);
    playFunGif(gif);
    setFlashed(gif);
    window.setTimeout(() => setFlashed((current) => (current === gif ? null : current)), 600);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const index = Number(event.key) - 1;
      if (index >= 0 && index < KEYED) {
        event.preventDefault();
        mark(GIFS[index].src);
      } else if ((event.key === "z" || event.key === "Z" || event.key === "Backspace") && lab.undoable > 0) {
        event.preventDefault();
        void lab.undoMark();
      } else if (event.key === "Escape" && reviewOpen) {
        setReviewOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <aside className="train" aria-label="Train Fun Mode">
      {reviewOpen && (
        <section className="train-review" aria-label="Saved moments">
          <header>
            <h2>Saved moments <span>{lab.examples.length}</span></h2>
            <div className="train-review-actions">
              <button type="button" className="train-chip" disabled={!lab.examples.length} onClick={() => void lab.exportExamples()}>
                Export for Claude
              </button>
              <button
                type="button"
                className="train-text-button"
                disabled={!lab.examples.length}
                onClick={() => {
                  if (window.confirm("Delete every saved moment?")) void lab.clearExamples();
                }}
              >
                Clear all
              </button>
            </div>
          </header>
          <div className="train-review-songs">
            <h3>
              Whole songs <span>{confirmedTakes.length} confirmed</span>
            </h3>
            <button type="button" className="train-chip" disabled={!unexported} onClick={() => void lab.exportTakes()}>
              Export {unexported ? `${unexported} new ` : ""}song{unexported === 1 ? "" : "s"} for Claude
            </button>
          </div>
          {lab.takes.length === 0 ? (
            <p className="train-empty">No whole songs yet. Start a song from the beginning with training open.</p>
          ) : (
            <ul>
              {lab.takes.map((take) => (
                <SavedTake
                  key={take.id}
                  take={take}
                  onDelete={() => {
                    if (window.confirm(`Delete the recording of “${take.song.title}”?`)) void lab.deleteTake(take.id);
                  }}
                />
              ))}
            </ul>
          )}
          <h3 className="train-review-subhead">Marked moments</h3>
          <p className="train-legend">
            <i className="is-energy" /> loudness <i className="is-tension" /> build-up <i className="is-mark" /> your mark{" "}
            <i className="is-auto" /> VizJam fired
          </p>
          {lab.examples.length === 0 ? (
            <p className="train-empty">Nothing saved yet. Tap a GIF while a song plays.</p>
          ) : (
            <ul>
              {lab.examples.map((example) => (
                <SavedMoment key={example.id} example={example} onDelete={() => void lab.deleteExample(example.id)} />
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="train-dock">
        <header className="train-head">
          <div className="train-title">
            <span className={"train-dot" + (listening ? " is-live" : "")} />
            <h1>
              Train <em>Fun Mode</em>
            </h1>
          </div>
          <div className="train-readout" aria-live="off">
            {listening ? (
              <>
                <span>{readout.locked && readout.bpm ? `${readout.bpm} BPM` : "Finding the beat"}</span>
                <span>{SECTION_NAMES[readout.section] ?? readout.section}</span>
                <span className="train-tension" title="How much the song has been building">
                  build-up
                  <span className="train-tension-track">
                    <b style={{ width: `${Math.round(readout.tension * 100)}%` }} />
                  </span>
                </span>
              </>
            ) : (
              <span>{captureStatus === "capturing" ? "Getting ready…" : "Play some music to start"}</span>
            )}
          </div>
          <div className="train-head-actions">
            <button type="button" className="train-chip" onClick={() => setReviewOpen((open) => !open)} aria-expanded={reviewOpen}>
              {lab.pendingCount > 0 ? "Saving…" : "Saved"} <b>{lab.examples.length + lab.pendingCount}</b>
            </button>
            <button type="button" className="ag-icon-button train-close" onClick={closeTraining} aria-label="Close training">
              ×
            </button>
          </div>
        </header>

        <p className="train-hint">
          Tap a GIF <strong>the moment</strong> the music deserves one, or press <kbd>1</kbd>–<kbd>{KEYED}</kbd>; <kbd>Z</kbd> undoes. Scroll for all {GIFS.length}.
        </p>
        <p className={"train-take" + (lab.recording ? " is-recording" : "")} aria-live="polite">
          {lab.recording ? (
            <>
              <span className="train-take-dot" />
              Recording the whole song: <strong>{lab.recording.title}</strong> · {formatLength(lab.recording.elapsedMs)} ·{" "}
              {lab.recording.marks} marked
              {lab.recording.marks > 0 && (
                <button type="button" className="train-undo" onClick={() => void lab.undoMark()} title="Undo the last mark  Z">
                  Undo last mark
                </button>
              )}
            </>
          ) : (
            lab.takeNote ?? "Start a song from the beginning to record it whole. Mark every moment it deserves."
          )}
        </p>

        <div className="train-gifs">
          {GIFS.map((gif, index) => (
            <button
              type="button"
              key={gif.src}
              className={"train-gif" + (flashed === gif.src ? " is-flashed" : "")}
              onClick={() => mark(gif.src)}
              disabled={!listening}
              aria-label={index < KEYED ? `${gif.label} (${index + 1})` : gif.label}
              title={gif.label}
            >
              <img src={gif.src} alt="" draggable={false} loading="lazy" decoding="async" />
              {index < KEYED && <span>{index + 1}</span>}
            </button>
          ))}
        </div>

        {awaitingTake && <TakeConfirm take={awaitingTake} onAnswer={(allMarked) => void lab.confirmTake(awaitingTake.id, allMarked)} />}
        {/* While a whole song records, there's nothing to rate: every moment
            not marked counts as "shouldn't fire" already. */}
        {latestTrigger && !lab.recording && (
          <TriggerPrompt trigger={latestTrigger} onRate={(rating) => lab.rateTrigger(latestTrigger, rating)} />
        )}
        {lab.error && <p className="train-error">{lab.error}</p>}
      </div>
    </aside>
  );
};
