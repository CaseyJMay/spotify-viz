import { Bands, Song, Config, Ripple } from "../types";
import {
  FOOTER_HEIGHT,
  ART_SIZE,
  ART_X,
  PROGRESS_BAR_HEIGHT,
  PROGRESS_BAR_OFFSET_Y,
  ALBUM_RADIUS,
  RIPPLE_LIFETIME,
  RIPPLE_OPACITY,
  RIPPLE_LINE_WIDTH,
} from "../constants";
import { drawRoundedRect, drawEllipsedText, setFittedCanvasFont } from "../utils";
import { getVisualizer, DEFAULT_VISUALIZER } from "../visualizers";
import { getBackground, DEFAULT_BACKGROUND } from "../backgrounds";

interface DrawVisualizerParams {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  bands: Bands;
  song: Song;
  config: Config;
  gradientColors: string[];
  previousGradientColors: string[];
  transitionProgress: number;
  albumImage: HTMLImageElement | null;
  ripples: Ripple[];
  lastRippleTrigger: number;
  menuVisible: boolean;
  showSongInfo: boolean;
}

export function drawVisualizer({
  ctx,
  canvas,
  bands,
  song,
  config,
  gradientColors,
  previousGradientColors,
  transitionProgress,
  albumImage,
  ripples,
  lastRippleTrigger,
  menuVisible,
  showSongInfo,
}: DrawVisualizerParams): void {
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
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;

  const backgroundId = config.background || DEFAULT_BACKGROUND;
  ctx.save();
  getBackground(backgroundId).draw({
    ctx,
    canvas,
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
    bands,
    song,
    config,
    gradientColors,
    transitionProgress,
    albumImage,
    ripples,
    lastRippleTrigger,
    menuVisible,
  });
  ctx.restore();

  // Draw ripples with controlled distortion
  ctx.save();
  const nowTime = performance.now();
  const maxRippleRadius = Math.sqrt(centerX * centerX + centerY * centerY);
  ripples
    .filter((ripple) => {
      const elapsed = nowTime - ripple.startTime;
      return elapsed <= RIPPLE_LIFETIME;
    })
    .forEach((ripple) => {
      const elapsed = nowTime - ripple.startTime;
      const t = elapsed / RIPPLE_LIFETIME;
      const baseRadius = ALBUM_RADIUS + t * (maxRippleRadius - ALBUM_RADIUS);
      // Faster fade out - exponential curve for quicker opacity fade while keeping expansion speed
      const fadeCurve = Math.pow(1 - t, 2.5); // Exponential fade - fades out faster
      const opacity = RIPPLE_OPACITY * fadeCurve;
      
      // Use ripple startTime as seed for consistent distortion per ripple
      const seed = ripple.startTime;
      const distortionAmount = 5 * (1 - t * 0.5); // Reduced distortion, less as ripple expands
      const waveFrequency = 8; // Lower frequency for smoother waves
      
      ctx.strokeStyle = `rgba(255, 255, 255, ${opacity})`;
      ctx.lineWidth = RIPPLE_LINE_WIDTH;
      ctx.beginPath();
      
      // Draw wavy circle with smooth curves
      const numPoints = 128; // More points for smoother curves
      const points: Array<{ x: number; y: number }> = [];
      
      // Calculate all points first
      for (let i = 0; i <= numPoints; i++) {
        const angle = (i / numPoints) * Math.PI * 2;
        
        // Add smoother wave distortion using sine waves with lower frequencies
        const wave1 = Math.sin(angle * waveFrequency + seed * 0.001) * distortionAmount;
        const wave2 = Math.sin(angle * (waveFrequency * 1.5) + seed * 0.0015) * (distortionAmount * 0.5);
        const wave3 = Math.sin(angle * (waveFrequency * 2.1) + seed * 0.0008) * (distortionAmount * 0.3);
        
        // Combine waves for organic distortion
        const radius = baseRadius + wave1 + wave2 + wave3;
        
        const x = centerX + Math.cos(angle) * radius;
        const y = centerY + Math.sin(angle) * radius;
        points.push({ x, y });
      }
      
      // Draw with smooth bezier curves
      if (points.length > 0) {
        ctx.moveTo(points[0].x, points[0].y);
        
        for (let i = 1; i < points.length; i++) {
          const p0 = points[(i - 1 + points.length) % points.length];
          const p1 = points[i % points.length];
          const p2 = points[(i + 1) % points.length];
          
          // Calculate control points for smooth bezier curve
          const cp1x = p0.x + (p1.x - p0.x) * 0.5;
          const cp1y = p0.y + (p1.y - p0.y) * 0.5;
          const cp2x = p1.x - (p2.x - p1.x) * 0.5;
          const cp2y = p1.y - (p2.y - p1.y) * 0.5;
          
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p1.x, p1.y);
        }
      }
      
      ctx.closePath();
      ctx.stroke();
    });
  ctx.restore();

  // Draw footer (track card) only when Spotify metadata is connected.
  if (menuVisible && showSongInfo) {
    drawFooter(ctx, canvas, song, albumImage);
  }
}

function drawFooter(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, song: Song, albumImage: HTMLImageElement | null): void {
  const footerY = canvas.height - FOOTER_HEIGHT;
  const artSize = Math.max(64, Math.min(ART_SIZE, canvas.width * 0.11, FOOTER_HEIGHT - 48));
  const artX = Math.max(18, Math.min(ART_X, canvas.width * 0.035));
  const progressBarY = footerY + FOOTER_HEIGHT - PROGRESS_BAR_OFFSET_Y;
  const artY = progressBarY - artSize + 5;
  ctx.save();

  ctx.save();
  ctx.beginPath();
  const radius = Math.max(5, artSize * 0.055);
  ctx.roundRect(artX, artY, artSize, artSize, radius);
  ctx.clip();
  if (albumImage) {
    ctx.drawImage(albumImage, artX, artY, artSize, artSize);
  } else {
    const placeholder = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
    placeholder.addColorStop(0, "rgba(255,255,255,.12)");
    placeholder.addColorStop(1, "rgba(255,255,255,.035)");
    ctx.fillStyle = placeholder;
    ctx.fillRect(artX, artY, artSize, artSize);
  }
  ctx.restore();

  const textX = artX + artSize + Math.max(14, artSize * 0.17);
  const maxTextWidth = Math.max(0, canvas.width - textX - Math.max(24, canvas.width * 0.035));
  const textBaseY = progressBarY - 14;
  const title = song.title.trim();
  const artists = song.artists.trim();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  if (title && maxTextWidth >= 48) {
    setFittedCanvasFont(ctx, title, 700, Math.max(17, Math.min(23, canvas.width / 70)), 15, maxTextWidth);
    ctx.fillStyle = "#ffffff";
    drawEllipsedText(ctx, title, textX, textBaseY - 27, maxTextWidth);
  }
  if (artists && maxTextWidth >= 48) {
    setFittedCanvasFont(ctx, artists, 400, Math.max(14, Math.min(18, canvas.width / 88)), 13, maxTextWidth);
    ctx.fillStyle = "rgba(255,255,255,.7)";
    drawEllipsedText(ctx, artists, textX, textBaseY - 2, maxTextWidth);
  }
  if (song.progress >= 0 && maxTextWidth > 0) {
    const elapsedWidth = maxTextWidth * Math.max(0, Math.min(1, song.progress));
    const trackY = progressBarY + (PROGRESS_BAR_HEIGHT - 2) / 2;
    ctx.fillStyle = "rgba(255,255,255,.3)";
    drawRoundedRect(ctx, textX, trackY, maxTextWidth, 2, 1);
    if (elapsedWidth > 0) {
      ctx.fillStyle = "#fff";
      drawRoundedRect(ctx, textX, progressBarY, elapsedWidth, PROGRESS_BAR_HEIGHT, 1.5);
    }
  }
  ctx.restore();
}
