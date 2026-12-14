import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { colorWithAlpha, drawAlbumDisc, paletteColor } from "./visualizerUtils";
import { getAudioResponse, sampleSpectrum } from "./audioResponse";

function traceSmoothLoop(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>
): void {
  const count = points.length;
  const midpoint = (a: number, b: number) => (a + b) / 2;
  const last = points[count - 1];
  const first = points[0];
  ctx.moveTo(midpoint(last.x, first.x), midpoint(last.y, first.y));
  for (let index = 0; index < count; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % count];
    ctx.quadraticCurveTo(
      current.x,
      current.y,
      midpoint(current.x, next.x),
      midpoint(current.y, next.y)
    );
  }
  ctx.closePath();
}

function foldedSpectrum(spectrum: number[], progress: number): number {
  const folded = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
  return (
    sampleSpectrum(spectrum, Math.max(0, folded - 0.035)) * 0.2 +
    sampleSpectrum(spectrum, folded) * 0.6 +
    sampleSpectrum(spectrum, Math.min(1, folded + 0.035)) * 0.2
  );
}

export const topographicEchoesVisualizer: Visualizer = {
  name: "Contour Bloom",
  description: "Seamless contour rings carry distinct frequencies outward from the artwork",
  draw: (params) => {
    const { ctx, canvas, bands, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const time = performance.now() / 1000;
    const audio = getAudioResponse(bands);

    const ringCount = 7;
    const maxRadius = Math.min(Math.min(canvas.width, canvas.height) * 0.47, ALBUM_RADIUS + 390);
    const spacing = Math.max(25, (maxRadius - ALBUM_RADIUS - 32) / (ringCount - 1));
    const lineGradient = ctx.createLinearGradient(
      centerX - maxRadius,
      centerY - maxRadius,
      centerX + maxRadius,
      centerY + maxRadius
    );
    lineGradient.addColorStop(0, colorWithAlpha(paletteColor(gradientColors, 0), 0.82));
    lineGradient.addColorStop(0.52, "rgba(255,255,255,.54)");
    lineGradient.addColorStop(1, colorWithAlpha(paletteColor(gradientColors, 2), 0.78));

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = lineGradient;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let ring = ringCount - 1; ring >= 0; ring -= 1) {
      const baseRadius =
        ALBUM_RADIUS + 32 + ring * spacing +
        audio.bass * (18 + (ringCount - ring) * 2.4) +
        audio.transient * 20 * (1 - ring / ringCount);
      const innerStrength = 1 - ring / (ringCount + 1);
      const points: Array<{ x: number; y: number }> = [];
      const samples = 128;

      for (let sample = 0; sample < samples; sample += 1) {
        const progress = sample / samples;
        const angle = progress * Math.PI * 2 + time * 0.014;
        const frequency = foldedSpectrum(audio.spectrum, progress);
        const broadShape =
          Math.sin(angle * 2 - time * 0.13 + ring * 0.55) * (3 + audio.mids * 14) +
          Math.sin(angle * 3 + time * 0.09 - ring * 0.63) * (2 + audio.highs * 8);
        const frequencyContour = frequency * (44 + innerStrength * 52);
        const radius = baseRadius + broadShape + frequencyContour;
        points.push({
          x: centerX + Math.cos(angle) * radius,
          y: centerY + Math.sin(angle) * radius,
        });
      }

      ctx.globalAlpha = 0.22 + innerStrength * 0.38 + audio.amplitude * 0.17;
      ctx.lineWidth = 1 + innerStrength * 0.8 + audio.highs * 0.5;
      ctx.shadowBlur = ring <= 1 ? 10 + audio.highs * 12 : 0;
      ctx.shadowColor = colorWithAlpha(paletteColor(gradientColors, ring), 0.32);
      ctx.beginPath();
      traceSmoothLoop(ctx, points);
      ctx.stroke();
    }
    ctx.restore();

    drawAlbumDisc(params);
  },
};
