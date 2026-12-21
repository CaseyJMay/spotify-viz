import { Visualizer } from "./types";
import { colorWithAlpha, createFollower, discRadius, drawAlbumDisc, glowColor, vividColor } from "./visualizerUtils";
import { sampleSpectrum } from "./audioResponse";

// Halo: the VizJam mark as a ring-shaped equalizer. Bars of stacked light
// segments around the artwork, mirrored left and right: bass at the top,
// treble at the bottom. Bars snap up with the music and fall fast; a peak cap
// floats above each one and drops back under gravity, like a hardware meter.
// The first beat of each bar sends a bright sweep round the ring from the top.

const BARS = 96;
const SEGMENT = 4; // px, along the bar
const GAP = 2.5;
const HOLD_MS = 260;
const GRAVITY = 0.0000042; // level units per ms²

const peaks = new Float32Array(BARS);
const peakHeldUntil = new Float64Array(BARS);
const peakSpeed = new Float32Array(BARS);
const lift = createFollower(25, 220);
let lastFrameAt = performance.now();
let lastPulseCount = -1;
let sweepStartedAt = -Infinity;

export const radialBarsVisualizer: Visualizer = {
  name: "Halo",
  description: "A ring-shaped equalizer of light around the artwork",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const now = performance.now();
    const dt = Math.min(100, Math.max(0, now - lastFrameAt));
    lastFrameAt = now;
    const time = now / 1000;
    const kick = lift(music.pulse.value, now);
    const inner = discRadius(params) + 18;
    // Kept short: the ring should sit close round the art, not fill the screen.
    const reach = Math.min(84, Math.min(canvas.width, canvas.height) * 0.09);
    const maxSegments = Math.max(5, Math.floor(reach / (SEGMENT + GAP)));
    const rotation = -Math.PI / 2 + Math.sin(time * 0.04) * 0.05;
    const barWidth = Math.max(2, ((Math.PI * 2 * inner) / BARS) * 0.56);

    if (music.pulse.count !== lastPulseCount) {
      if (lastPulseCount >= 0 && music.pulse.downbeat) sweepStartedAt = now;
      lastPulseCount = music.pulse.count;
    }
    // The sweep runs from the top (bass) to the bottom (treble) in 0.7 s.
    const sweepAt = (now - sweepStartedAt) / 700;
    const sweeping = sweepAt >= 0 && sweepAt <= 1.25;

    const a = vividColor(gradientColors, 0);
    const b = vividColor(gradientColors, 1);
    const capColor = glowColor(gradientColors, 0);

    // Segment rows, inner to outer, each its own colour from a to b.
    const rows: Path2D[] = Array.from({ length: maxSegments }, () => new Path2D());
    const glow = new Path2D();
    const caps = new Path2D();
    const bright = new Path2D();

    for (let i = 0; i < BARS; i += 1) {
      const progress = i / BARS;
      const folded = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
      // Bass gets more of the ring than its share of bands: it's what people feel.
      // Compressed so only the strongest bands reach the top; most of the ring
      // sits low and moves a little, and the peaks stand out against it.
      const level = Math.min(1, Math.pow(sampleSpectrum(music.spectrumFast, Math.pow(folded, 1.25)), 1.35) * 0.92 + kick * 0.05);

      // Peak caps: pushed up by the bar, held a moment, then fall under gravity.
      if (level >= peaks[i]) {
        peaks[i] = level;
        peakHeldUntil[i] = now + HOLD_MS;
        peakSpeed[i] = 0;
      } else if (now > peakHeldUntil[i]) {
        peakSpeed[i] += GRAVITY * dt;
        peaks[i] = Math.max(level, peaks[i] - peakSpeed[i] * dt);
      }

      const sweep = sweeping ? Math.max(0, 1 - Math.abs(folded - sweepAt) / 0.09) : 0;
      const lit = Math.min(maxSegments, Math.round(level * maxSegments) + (sweep > 0.4 ? 1 : 0));
      const angle = rotation + progress * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = (r: number) => centerX + cos * r;
      const y = (r: number) => centerY + sin * r;

      // Every bar shows at least a stub, so the ring never disappears.
      const shown = Math.max(1, lit);
      for (let s = 0; s < shown; s += 1) {
        const r0 = inner + s * (SEGMENT + GAP);
        rows[s].moveTo(x(r0), y(r0));
        rows[s].lineTo(x(r0 + SEGMENT), y(r0 + SEGMENT));
        if (sweep > 0) {
          bright.moveTo(x(r0), y(r0));
          bright.lineTo(x(r0 + SEGMENT), y(r0 + SEGMENT));
        }
      }
      if (lit > 0) {
        const end = inner + lit * (SEGMENT + GAP) - GAP;
        glow.moveTo(x(inner), y(inner));
        glow.lineTo(x(end), y(end));
      }

      if (peaks[i] > 0.06) {
        const capRadius = inner + Math.round(peaks[i] * maxSegments) * (SEGMENT + GAP) + 1;
        caps.moveTo(x(capRadius), y(capRadius));
        caps.lineTo(x(capRadius + 2), y(capRadius + 2));
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "butt";

    // Soft bloom behind the bars, in a sweep of the album's colours.
    // Older browsers (TVs) have no conic gradients; a straight blend reads the same.
    const sweepGradient =
      typeof ctx.createConicGradient === "function"
        ? ctx.createConicGradient(rotation, centerX, centerY)
        : ctx.createLinearGradient(centerX - inner * 2, centerY, centerX + inner * 2, centerY);
    sweepGradient.addColorStop(0, a);
    sweepGradient.addColorStop(0.5, b);
    sweepGradient.addColorStop(1, a);
    ctx.strokeStyle = sweepGradient;
    ctx.globalAlpha = 0.05 + music.energy * 0.06 + kick * 0.05;
    ctx.lineWidth = barWidth * 2.2;
    ctx.stroke(glow);

    // The segments: inner rows in the first colour, shading to the second.
    ctx.lineWidth = barWidth;
    for (let s = 0; s < maxSegments; s += 1) {
      const t = s / Math.max(1, maxSegments - 1);
      ctx.globalAlpha = Math.min(1, 0.38 + 0.3 * (1 - t) + kick * 0.08);
      ctx.strokeStyle = mix(a, b, t);
      ctx.stroke(rows[s]);
    }

    // The downbeat sweep: the segments it passes over light up.
    if (sweeping) {
      ctx.globalAlpha = 0.3 * Math.max(0, 1 - sweepAt * 0.6);
      ctx.strokeStyle = capColor;
      ctx.stroke(bright);
    }

    // Peak caps: small, bright, slightly wider than the bars.
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = capColor;
    ctx.lineWidth = barWidth;
    ctx.stroke(caps);

    // Hairline circles: the ring the bars grow from, and the meter's edge.
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeStyle = colorWithAlpha(capColor, 0.16 + kick * 0.14);
    ctx.beginPath();
    ctx.arc(centerX, centerY, inner - 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = colorWithAlpha(b, 0.05 + music.highs * 0.06);
    ctx.setLineDash([2, 10]);
    ctx.lineDashOffset = -time * 8;
    ctx.beginPath();
    ctx.arc(centerX, centerY, inner + maxSegments * (SEGMENT + GAP) + 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    drawAlbumDisc(params);
  },
};

function channels(color: string): number[] {
  const m = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [255, 255, 255];
}

function mix(from: string, to: string, t: number): string {
  const x = channels(from);
  const y = channels(to);
  return "rgb(" + x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(", ") + ")";
}
