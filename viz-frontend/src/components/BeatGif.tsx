import React, { useEffect, useRef, useState } from "react";
import { getMusic } from "../audio/live";
import { chooseBeatsPerLoop, frameAt, loopPosition, makeTimeline, type GifTimeline } from "../funMode/beatSync";

// A GIF that moves in time with the music. It's decoded frame by frame
// (WebCodecs' ImageDecoder) and drawn to a canvas, with each frame chosen
// from the engine's beat clock instead of the GIF's own timer. Where
// ImageDecoder isn't available (older Safari) it falls back to a plain <img>.

interface LoadedGif {
  decoder: ImageDecoder;
  timeline: GifTimeline;
}

const loaded = new Map<string, Promise<LoadedGif | null>>();

/** Fetch and read a GIF's frame timings. Cached, so calling it early warms it. */
export function preloadBeatGif(src: string): Promise<LoadedGif | null> {
  let entry = loaded.get(src);
  if (!entry) {
    entry = (async () => {
      if (typeof ImageDecoder === "undefined") return null;
      try {
        const data = await fetch(src).then((response) => response.arrayBuffer());
        const type = /\.webp($|\?)/i.test(src) ? "image/webp" : "image/gif";
        const decoder = new ImageDecoder({ data, type });
        await decoder.tracks.ready;
        const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
        const durations: number[] = [];
        for (let index = 0; index < count; index += 1) {
          const { image } = await decoder.decode({ frameIndex: index });
          durations.push((image.duration ?? 100000) / 1000);
          image.close();
        }
        return durations.length > 1 ? { decoder, timeline: makeTimeline(durations) } : null;
      } catch {
        return null;
      }
    })();
    loaded.set(src, entry);
  }
  return entry;
}

interface BeatGifProps {
  src: string;
  /** Where in the loop the motion hits (0..1). */
  beatAt?: number;
  width: number;
  height: number;
}

export const BeatGif: React.FC<BeatGifProps> = ({ src, beatAt, width, height }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(typeof ImageDecoder === "undefined");

  useEffect(() => {
    if (fallback) return;
    let cancelled = false;
    let frameRequest = 0;
    const startedAt = performance.now();
    // Beat clock at landing, rounded to the nearest beat so the loop's hit
    // point sits on the beat grid. Fixed once the tempo is known.
    let startBeat: number | null = null;
    let sync: { beats: number; rate: number } | null = null;

    void preloadBeatGif(src).then((gif) => {
      if (cancelled) return;
      if (!gif) {
        setFallback(true);
        return;
      }
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      let shown = -1;
      let pending = false;

      const tick = () => {
        if (cancelled) return;
        const now = performance.now();
        const { beat } = getMusic();
        const beatClock = beat.count + beat.phase;
        if (beat.locked && beat.bpm > 0) {
          if (startBeat === null) startBeat = Math.round(beatClock);
          if (!sync) sync = chooseBeatsPerLoop(gif.timeline.total, 60000 / beat.bpm);
        }
        const position = loopPosition({
          beatsElapsed: beat.locked && startBeat !== null && sync ? beatClock - startBeat : null,
          beats: sync?.beats ?? null,
          elapsedMs: now - startedAt,
          loopMs: gif.timeline.total,
          beatAt,
        });
        const index = frameAt(gif.timeline, position);
        if (index !== shown && !pending) {
          pending = true;
          gif.decoder
            .decode({ frameIndex: index })
            .then(({ image }) => {
              if (!cancelled) {
                drawCover(ctx, canvas, image);
                shown = index;
              }
              image.close();
            })
            .catch(() => undefined)
            .finally(() => {
              pending = false;
            });
        }
        frameRequest = requestAnimationFrame(tick);
      };
      tick();
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameRequest);
    };
  }, [src, beatAt, fallback]);

  if (fallback) {
    return <img src={src} alt="" draggable={false} decoding="async" loading="eager" />;
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  return <canvas ref={canvasRef} width={Math.round(width * dpr)} height={Math.round(height * dpr)} />;
};

/** Draw a frame filling the canvas, cropped like object-fit: cover. */
function drawCover(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, frame: VideoFrame): void {
  const sw = frame.displayWidth;
  const sh = frame.displayHeight;
  const scale = Math.max(canvas.width / sw, canvas.height / sh);
  const cw = canvas.width / scale;
  const ch = canvas.height / scale;
  ctx.drawImage(frame, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
}
