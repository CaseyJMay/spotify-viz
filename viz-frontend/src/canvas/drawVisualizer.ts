import { Bands, Song, Config, Ripple } from "../types";
import { ALBUM_RADIUS, RIPPLE_LIFETIME } from "../constants";
import { colorWithAlpha, glowColor } from "../visualizers/visualizerUtils";
import { getVisualizer, DEFAULT_VISUALIZER } from "../visualizers";
import { getBackground, DEFAULT_BACKGROUND } from "../backgrounds";
import type { MusicState } from "../audio/engine";
import { sceneScale } from "./sceneScale";

interface DrawVisualizerParams {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  music: MusicState;
  song: Song;
  config: Config;
  gradientColors: string[];
  previousGradientColors: string[];
  transitionProgress: number;
  albumImage: HTMLImageElement | null;
  ripples: Ripple[];
  menuVisible: boolean;
  /** Canvas pixels per CSS pixel (below 1 when a slow TV draws at lower resolution). */
  pixelScale?: number;
}

export function drawVisualizer({
  ctx,
  canvas: screen,
  music,
  song,
  config,
  gradientColors,
  previousGradientColors,
  transitionProgress,
  albumImage,
  ripples,
  menuVisible,
  pixelScale = 1,
}: DrawVisualizerParams): void {
  const bands = music.bands as Bands;
  // Canvas state survives clearRect and animation frames. Reset it so an
  // effect cannot leak shadows, filters, alpha, or blending into the next frame.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.setLineDash([]);
  ctx.clearRect(0, 0, screen.width, screen.height);

  // In a small window, draw the whole scene at its designed size and shrink
  // it to fit: the visuals see a larger canvas, scaled down.
  const scale = sceneScale(screen.width / pixelScale, screen.height / pixelScale) * pixelScale;
  const canvas =
    scale !== 1 ? ({ width: screen.width / scale, height: screen.height / scale } as HTMLCanvasElement) : screen;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;

  const backgroundId = config.background || DEFAULT_BACKGROUND;
  ctx.save();
  getBackground(backgroundId).draw({
    ctx,
    canvas,
    music,
    bands,
    song,
    gradientColors,
    previousGradientColors,
    transitionProgress,
    albumImage,
  });
  ctx.restore();

  // Draw selected visualizer
  const visualizerId = config.visualizer || DEFAULT_VISUALIZER;
  const visualizer = getVisualizer(visualizerId);
  ctx.save();
  visualizer.draw({
    ctx,
    canvas,
    music,
    bands,
    song,
    config,
    gradientColors,
    transitionProgress,
    albumImage,
    ripples,
    menuVisible,
  });
  ctx.restore();

  if (ripples.length > 0) drawLightRings(ctx, canvas, music, ripples, gradientColors, config.bassThump);
}

/** Rings of light that leave the artwork on the beat and fade as they travel. */
function drawLightRings(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  music: MusicState,
  ripples: Ripple[],
  gradientColors: string[],
  breathing: boolean
): void {
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;
  const start = ALBUM_RADIUS * (1 + (breathing ? 0.04 * music.pulse.value : 0)) + 6;
  const reach = Math.max(canvas.width, canvas.height) * 0.55;
  const color = glowColor(gradientColors, 0);
  const now = performance.now();

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (const ripple of ripples) {
    const t = (now - ripple.startTime) / RIPPLE_LIFETIME;
    if (t < 0 || t >= 1) continue;
    const eased = 1 - Math.pow(1 - t, 3);
    const radius = start + eased * (reach - start);
    const fade = Math.pow(1 - t, 1.6) * ripple.level * (ripple.downbeat ? 0.6 : 0.32);
    // A wide faint band for the glow, then the bright thin line.
    ctx.strokeStyle = colorWithAlpha(color, fade * 0.18);
    ctx.lineWidth = 10 + 14 * t;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = colorWithAlpha(color, fade);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
