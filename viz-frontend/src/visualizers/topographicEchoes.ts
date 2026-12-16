import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { discRadius, drawAlbumDisc, glowColor } from "./visualizerUtils";
import { pulseShape } from "../audio/engine";
import { sampleSpectrum } from "./audioResponse";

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
  description: "Contour lines of light; each bass hit travels outward through them",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const now = performance.now();
    const time = now / 1000;
    const pulse = music.pulse;
    const inner = discRadius(params);

    const ringCount = 7;
    const maxRadius = Math.min(Math.min(canvas.width, canvas.height) * 0.47, ALBUM_RADIUS + 390);
    const spacing = Math.max(25, (maxRadius - ALBUM_RADIUS - 32) / (ringCount - 1));
    const a = glowColor(gradientColors, 0);
    const b = glowColor(gradientColors, 2);
    const lineGradient = ctx.createLinearGradient(
      centerX - maxRadius,
      centerY - maxRadius,
      centerX + maxRadius,
      centerY + maxRadius
    );
    lineGradient.addColorStop(0, a);
    lineGradient.addColorStop(0.52, "rgb(250, 246, 240)");
    lineGradient.addColorStop(1, b);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = lineGradient;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let ring = ringCount - 1; ring >= 0; ring -= 1) {
      const outward = ring / (ringCount - 1);
      // Each bass hit reaches this ring a little later than the one inside it,
      // so it reads as a wave leaving the artwork. Same shape every hit.
      const wave = pulse.level * pulseShape(now - pulse.lastAt - ring * 55) * (1 - outward * 0.5);
      const baseRadius = inner + 32 + ring * spacing + music.low * (10 + (ringCount - ring) * 2) + wave * 22;
      const innerStrength = 1 - ring / (ringCount + 1);
      const points: Array<{ x: number; y: number }> = [];
      const samples = 144;

      for (let sample = 0; sample < samples; sample += 1) {
        const progress = sample / samples;
        const angle = progress * Math.PI * 2 + time * 0.014;
        const frequency = foldedSpectrum(music.spectrum, progress);
        const broadShape =
          Math.sin(angle * 2 - time * 0.13 + ring * 0.55) * (3 + music.mids * 7) +
          Math.sin(angle * 3 + time * 0.09 - ring * 0.63) * (2 + music.highs * 4);
        const frequencyContour = frequency * (16 + innerStrength * 26);
        const radius = baseRadius + broadShape + frequencyContour;
        points.push({
          x: centerX + Math.cos(angle) * radius,
          y: centerY + Math.sin(angle) * radius,
        });
      }

      ctx.beginPath();
      traceSmoothLoop(ctx, points);
      // A wide faint pass for glow, then the line itself.
      ctx.globalAlpha = (0.035 + innerStrength * 0.045) * (1 + wave);
      ctx.lineWidth = 7 + innerStrength * 4;
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, 0.1 + innerStrength * 0.3 + music.energy * 0.1 + wave * 0.35);
      ctx.lineWidth = 0.8 + innerStrength * 0.6 + wave * 0.8;
      ctx.stroke();
    }
    ctx.restore();

    drawAlbumDisc(params);
  },
};
