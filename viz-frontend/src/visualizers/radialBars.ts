import { Visualizer } from "./types";
import { colorWithAlpha, discRadius, drawAlbumDisc, glowColor } from "./visualizerUtils";
import { sampleSpectrum } from "./audioResponse";

// Halo: the VizJam mark come alive. A ring of fine ticks around the artwork,
// mirrored left and right: bass at the top, treble at the bottom. Each bass
// hit lifts the whole ring by the same amount.

const TICKS = 112;
const levels = new Float32Array(TICKS);
let lastFrameAt = performance.now();

export const radialBarsVisualizer: Visualizer = {
  name: "Halo",
  description: "A ring of light around the artwork, drawn by the spectrum",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const now = performance.now();
    const dt = Math.min(100, now - lastFrameAt);
    lastFrameAt = now;
    const time = now / 1000;
    const pulse = music.pulse.value;
    const inner = discRadius(params) + 20;
    const reach = Math.min(150, Math.min(canvas.width, canvas.height) * 0.16);
    const rotation = -Math.PI / 2 + Math.sin(time * 0.04) * 0.06;

    // Ticks rise quickly and settle slowly, so the ring reads as calm motion.
    const rise = 1 - Math.exp(-dt / 40);
    const fall = 1 - Math.exp(-dt / 220);
    const path = new Path2D();
    let total = 0;
    for (let i = 0; i < TICKS; i += 1) {
      const progress = i / TICKS;
      const folded = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
      // Bass occupies more of the ring than its share of bands: it's the
      // part people feel, and the top of the ring is where the eye goes.
      const target = sampleSpectrum(music.spectrum, Math.pow(folded, 1.25));
      levels[i] += (target - levels[i]) * (target > levels[i] ? rise : fall);
      const level = levels[i];
      total += level;
      // Like the mark: neighbouring ticks differ in length, so even a band at
      // full strength reads as a waveform rather than a flat plateau.
      const grain = 0.72 + 0.28 * Math.abs(Math.sin(i * 0.9 + time * 0.35));
      const shimmer = Math.sin(i * 1.3 + time * 1.7) * 0.5 + 0.5;
      const length = 3 + reach * (0.07 + 0.72 * Math.pow(level, 1.35) * grain) + pulse * 12 + shimmer * music.highs * 5;
      const angle = rotation + progress * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      path.moveTo(centerX + cos * inner, centerY + sin * inner);
      path.lineTo(centerX + cos * (inner + length), centerY + sin * (inner + length));
    }
    const average = total / TICKS;

    const a = glowColor(gradientColors, 0);
    const b = glowColor(gradientColors, 1);
    const white = "rgb(252, 249, 243)";
    const sweep = ctx.createConicGradient(rotation, centerX, centerY);
    sweep.addColorStop(0, white);
    sweep.addColorStop(0.25, a);
    sweep.addColorStop(0.5, b);
    sweep.addColorStop(0.75, a);
    sweep.addColorStop(1, white);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";
    ctx.strokeStyle = sweep;

    // Glow pass, then the ticks themselves.
    ctx.globalAlpha = 0.08 + average * 0.1 + pulse * 0.08;
    ctx.lineWidth = 6;
    ctx.stroke(path);
    ctx.globalAlpha = 0.5 + average * 0.3 + pulse * 0.12;
    ctx.lineWidth = 1.6;
    ctx.stroke(path);

    // A hairline circle the ticks grow from.
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colorWithAlpha(white, 0.14 + pulse * 0.16);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(centerX, centerY, inner - 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawAlbumDisc(params);
  },
};
