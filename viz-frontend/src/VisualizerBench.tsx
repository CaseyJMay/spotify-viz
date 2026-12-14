import React, { useEffect, useRef } from "react";
import type { Bands, Config, Song } from "./types";
import { spectrumCascadeVisualizer } from "./visualizers/spectrumCascade";

const config: Config = {
  ripples: false,
  bassThump: false,
  visualizer: "spectrumCascade",
  background: "chromaticAtmosphere",
};

const song: Song = {
  title: "",
  artists: "",
  album_cover: "",
  progress: -1,
  is_playing: true,
};

const events = [
  { bucket: 2, at: 0.05, duration: 0.42, strength: 52 },
  { bucket: 7, at: 0.32, duration: 0.18, strength: 42 },
  { bucket: 12, at: 0.58, duration: 0.68, strength: 48 },
  { bucket: 17, at: 0.9, duration: 0.22, strength: 39 },
  { bucket: 5, at: 1.18, duration: 0.34, strength: 55 },
  { bucket: 20, at: 1.52, duration: 0.16, strength: 46 },
  { bucket: 10, at: 1.76, duration: 0.56, strength: 49 },
  { bucket: 23, at: 2.12, duration: 0.24, strength: 44 },
  { bucket: 4, at: 2.43, duration: 0.2, strength: 58 },
  { bucket: 15, at: 2.66, duration: 0.46, strength: 45 },
];

function syntheticBands(seconds: number): Bands {
  const cycle = seconds % 3.35;
  const values = Array.from({ length: 25 }, (_, index) =>
    0.5 + Math.sin(seconds * 1.7 + index * 0.73) * 0.3
  );

  for (const event of events) {
    const elapsed = cycle - event.at;
    if (elapsed < 0 || elapsed > event.duration) continue;
    const attack = Math.min(1, elapsed / 0.055);
    const release = Math.min(1, (event.duration - elapsed) / 0.09);
    const envelope = Math.max(0, Math.min(attack, release));
    values[event.bucket] += event.strength * envelope;
    if (event.bucket > 0) values[event.bucket - 1] += event.strength * envelope * 0.18;
    if (event.bucket < 24) values[event.bucket + 1] += event.strength * envelope * 0.14;
  }

  return Object.fromEntries(
    values.map((value, index) => ["bucket" + (index + 1), Math.max(0, value)])
  );
}

export default function VisualizerBench(): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let animationFrame = 0;
    const startedAt = performance.now();

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (now: number) => {
      const seconds = (now - startedAt) / 1000;
      const background = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      background.addColorStop(0, "#071015");
      background.addColorStop(0.48, "#071c22");
      background.addColorStop(1, "#100b19");
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      spectrumCascadeVisualizer.draw({
        ctx,
        canvas,
        bands: syntheticBands(seconds),
        song,
        config,
        gradientColors: ["rgb(88, 218, 226)", "rgb(139, 114, 255)", "rgb(255, 125, 169)"],
        transitionProgress: 1,
        albumImage: null,
        ripples: [],
        lastRippleTrigger: 0,
        menuVisible: false,
      });
      animationFrame = requestAnimationFrame(draw);
    };

    animationFrame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} style={{ display: "block", width: "100vw", height: "100vh" }} />;
}
