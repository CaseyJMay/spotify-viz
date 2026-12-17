import React, { useEffect, useRef } from "react";
import { getMusic } from "../audio/live";
import { ALBUM_RADIUS } from "../constants";
import { sceneScale } from "../canvas/sceneScale";
import { vividColor } from "../visualizers/visualizerUtils";
import { onVisibilityChange, windowHidden } from "../native/visibility";
import "./ColorWave.css";

// Color wave: the scene rests in black and white, and colour breathes out of
// the record with the music, the way the aura does.
//
//   - Every bass hit pushes a soft bloom of colour out from the record; it
//     sinks back between hits. Its reach follows how hard the bass hits.
//   - The first beat of each bar reaches further.
//   - A drop floods the whole screen with colour, draining over a few seconds.
//   - The record's label always keeps a little colour, so the cover is never
//     quite lost.
//
// No edges and no outlines: colour fades into grey over a wide feather, so it
// reads as light, not as a shape.
//
//   restore  the bloom brings back the scene's own colours (pushed a little)
//   prism    the bloom is the album's colours, tinting the grey picture

export type ColorWaveMode = "off" | "restore" | "prism";

interface ColorWaveProps {
  mode: ColorWaveMode;
  /** The album palette. */
  getColors: () => string[];
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Eases toward a target: quick on the way up, slow on the way down. */
function follow(value: number, target: number, dt: number, riseMs: number, fallMs: number): number {
  const tau = target > value ? riseMs : fallMs;
  return value + (target - value) * (1 - Math.exp(-dt / tau));
}

function rgba(color: string, alpha: number): string {
  const m = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const a = clamp01(alpha).toFixed(3);
  return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a})` : `rgba(255, 255, 255, ${a})`;
}

export const ColorWave: React.FC<ColorWaveProps> = ({ mode, getColors }) => {
  const greyRef = useRef<HTMLDivElement>(null);
  const vividRef = useRef<HTMLDivElement>(null);
  const prismRef = useRef<HTMLDivElement>(null);
  const getColorsRef = useRef(getColors);
  getColorsRef.current = getColors;

  useEffect(() => {
    if (mode === "off") return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let frame = 0;
    let last = performance.now();
    let bloom = 0; // 0..1, the bass's push
    let bar = 0; // extra reach on the bar's first beat
    let barKick = 0; // ...and what it eases toward
    let flood = 0; // a drop's full-screen wash
    let floodKick = 0;
    let lastClimax = -Infinity;
    let epoch = -1;

    const draw = (now: number) => {
      // Pause with the main scene while the window is hidden.
      if (windowHidden()) return;
      frame = requestAnimationFrame(draw);
      const dt = Math.min(100, Math.max(1, now - last));
      last = now;
      const grey = greyRef.current;
      if (!grey) return;
      const music = getMusic();

      if (music.songEpoch !== epoch) {
        epoch = music.songEpoch;
        lastClimax = music.section.lastClimaxAt;
      }
      // The push: the bass's breath (it swells on every bass note and falls
      // back over a quarter second), shaped so small notes barely stir it.
      const push = music.silent ? 0 : Math.pow(clamp01(music.breath), 1.15);
      // Colour swells in over about a tenth of a second rather than snapping
      // on, so a hit reads as a breath of colour, not a flash.
      bloom = follow(bloom, push, dt, calm ? 220 : 110, calm ? 900 : 650);
      if (!music.silent && music.ring.fired && music.ring.downbeat) barKick = Math.max(barKick, 0.35 + 0.4 * music.ring.level);
      barKick = follow(barKick, 0, dt, 1, 420);
      bar = follow(bar, barKick, dt, 130, 750);
      if (music.section.lastClimaxAt !== lastClimax) {
        lastClimax = music.section.lastClimaxAt;
        floodKick = 1;
      }
      floodKick = follow(floodKick, 0, dt, 1, 900);
      flood = follow(flood, floodKick, dt, 260, 2600);

      const corner = Math.hypot(window.innerWidth, window.innerHeight) / 2;
      // The record's size on screen (it shrinks in a small window).
      const R = ALBUM_RADIUS * sceneScale();
      // How far colour reaches: the record and its aura at rest, far past it on
      // a hit, further on a bar, the whole screen on a drop.
      const reachT = clamp01(0.6 * bloom + 0.5 * bar);
      const reach = Math.max(
        // At rest it still covers the aura, so the aura's glow keeps its tint
        // and never pulses white.
        R * (1.7 + 2.0 * reachT) + (corner - R) * Math.pow(reachT, 1.3) * 1.05,
        flood * (corner + 200),
      );
      // How much colour inside it.
      const amount = clamp01(Math.max(0.45 + 0.55 * Math.max(bloom, bar), flood));
      const feather = Math.max(90, reach * 0.6);
      const inner = Math.max(0, reach - feather);

      if (mode === "restore") {
        // A hole in the grey: clear in the middle, closing smoothly to full grey.
        const hole = (1 - amount).toFixed(3);
        grey.style.maskImage = grey.style.webkitMaskImage =
          `radial-gradient(circle at 50% 50%, rgba(0,0,0,${hole}) 0px, rgba(0,0,0,${hole}) ${inner.toFixed(0)}px, ` +
          `rgba(0,0,0,${(1 - amount * 0.45).toFixed(3)}) ${(inner + feather * 0.5).toFixed(0)}px, #000 ${reach.toFixed(0)}px)`;
        const vivid = vividRef.current;
        if (vivid) {
          // Inside the bloom the colours are pushed a little, so their return
          // reads as colour, not a tint. Strongest on the hit itself.
          vivid.style.maskImage = vivid.style.webkitMaskImage =
            `radial-gradient(circle at 50% 50%, #000 0px, #000 ${inner.toFixed(0)}px, rgba(0,0,0,0) ${reach.toFixed(0)}px)`;
          vivid.style.opacity = clamp01(Math.max(bloom, bar, flood) * 0.7).toFixed(3);
        }
      } else {
        const prism = prismRef.current;
        if (prism) {
          const palette = getColorsRef.current();
          const a = vividColor(palette, 0);
          const b = vividColor(palette, 1);
          const c = vividColor(palette, 2);
          // The record keeps its own look; the colour lives in the light around it.
          const edge = R * 0.95;
          const out = Math.max(reach, R * 1.6);
          const mid = edge + (out - edge) * 0.45;
          prism.style.opacity = amount.toFixed(3);
          prism.style.background =
            `radial-gradient(circle at 50% 50%, ${rgba(a, 0)} 0px, ${rgba(a, 0)} ${edge.toFixed(0)}px, ` +
            `${rgba(a, 1)} ${(edge + 24).toFixed(0)}px, ${rgba(b, 0.9)} ${mid.toFixed(0)}px, ${rgba(c, 0)} ${out.toFixed(0)}px)`;
        }
      }
    };
    frame = requestAnimationFrame(draw);
    const stopWatching = onVisibilityChange(() => {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (!windowHidden()) frame = requestAnimationFrame(draw);
    });
    return () => {
      stopWatching();
      cancelAnimationFrame(frame);
    };
  }, [mode]);

  if (mode === "off") return null;
  return (
    <>
      <div ref={greyRef} className="color-wave-grey" aria-hidden="true" />
      {mode === "restore" && <div ref={vividRef} className="color-wave-vivid" aria-hidden="true" />}
      {mode === "prism" && <div ref={prismRef} className="color-wave-prism" aria-hidden="true" />}
    </>
  );
};
