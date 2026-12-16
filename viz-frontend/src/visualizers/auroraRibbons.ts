import { Visualizer } from "./types";
import { colorWithAlpha, createFollower, drawAlbumDisc, vividColor } from "./visualizerUtils";
import { sampleSpectrum } from "./audioResponse";

// Veil: aurora curtains drifting behind the artwork. Each curtain is brightest
// along its lower edge and fades upward, with faint rays running through it.
// The spectrum sets each curtain's height across the screen (bass in the
// middle, treble at the edges); bass hits brighten and lift them evenly.
//
// The curtains overlap, so their colours are kept rich (vividColor) and each
// one's brightness has a ceiling: three pale curtains peaking on the same bass
// hit used to add up to a flash of white.

interface Curtain {
  offset: number; // vertical position, as a share of the screen height
  height: number; // as a share of the screen height
  colorIndex: number;
  speed: number;
  phase: number;
  role: "low" | "mids" | "highs";
}

// Bass hits lift the curtains through an eased envelope, not the raw pulse.
const lift = createFollower(70, 420);
const roleFollowers = { low: createFollower(90, 500), mids: createFollower(90, 500), highs: createFollower(90, 500) };

const CURTAINS: Curtain[] = [
  { offset: 0.1, height: 0.34, colorIndex: 1, speed: 0.07, phase: 0.4, role: "low" },
  { offset: 0.02, height: 0.28, colorIndex: 0, speed: -0.05, phase: 2.2, role: "mids" },
  { offset: -0.06, height: 0.22, colorIndex: 2, speed: 0.09, phase: 4.1, role: "highs" },
];

export const auroraRibbonsVisualizer: Visualizer = {
  name: "Spectral Veil",
  description: "Aurora curtains of light, shaped by the spectrum",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const width = canvas.width;
    const height = canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;
    const time = performance.now() / 1000;
    const pulse = lift(music.pulse.value, performance.now());
    const roles = {
      low: roleFollowers.low(music.low, performance.now()),
      mids: roleFollowers.mids(music.mids, performance.now()),
      highs: roleFollowers.highs(music.highs, performance.now()),
    };
    const step = 6;
    const count = Math.ceil(width / step) + 1;

    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (const curtain of CURTAINS) {
      const color = vividColor(gradientColors, curtain.colorIndex);
      const roleEnergy = roles[curtain.role];
      const baseY = centerY + curtain.offset * height;
      const maxHeight = curtain.height * height;
      const base: number[] = [];
      const top: number[] = [];
      const edges: number[] = [];

      for (let i = 0; i < count; i += 1) {
        const x = i * step;
        const u = x / width;
        // Bass at the centre, treble towards both edges.
        const fromCenter = Math.min(1, Math.abs(x - centerX) / (width / 2));
        const band = sampleSpectrum(music.spectrum, fromCenter);
        const edge = Math.pow(Math.sin(Math.PI * u), 0.7);
        const sway =
          Math.sin(u * 5.1 + time * curtain.speed * 6 + curtain.phase) * 0.045 +
          Math.sin(u * 11.3 - time * curtain.speed * 9 + curtain.phase * 2) * 0.015;
        const y = baseY + sway * height;
        const h = maxHeight * edge * (0.25 + 0.55 * band + 0.2 * roleEnergy + 0.14 * pulse);
        base.push(y);
        top.push(y - h);
        edges.push(edge);
      }

      // The curtain: bright at its lower edge, fading upward.
      const gradient = ctx.createLinearGradient(0, baseY + 0.03 * height, 0, baseY - maxHeight);
      const strength = Math.min(0.3, 0.14 + roleEnergy * 0.12 + pulse * 0.06);
      gradient.addColorStop(0, colorWithAlpha(color, 0));
      gradient.addColorStop(0.08, colorWithAlpha(color, strength));
      gradient.addColorStop(0.45, colorWithAlpha(color, strength * 0.35));
      gradient.addColorStop(1, colorWithAlpha(color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(0, base[0]);
      for (let i = 1; i < count; i += 1) ctx.lineTo(i * step, base[i] + 8 * edges[i]);
      for (let i = count - 1; i >= 0; i -= 1) ctx.lineTo(i * step, top[i]);
      ctx.closePath();
      ctx.fill();

      // Rays: faint vertical threads that drift sideways through the curtain.
      ctx.strokeStyle = colorWithAlpha(color, 0.03 + roles.highs * 0.04 + pulse * 0.02);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const drift = (time * curtain.speed * 40) % 11;
      for (let i = 0; i < count; i += 2) {
        const x = i * step + drift;
        const index = Math.min(count - 1, Math.round(x / step));
        const reachUp = 0.55 + 0.45 * Math.sin(i * 1.7 + curtain.phase);
        ctx.moveTo(x, base[index]);
        ctx.lineTo(x, base[index] - (base[index] - top[index]) * reachUp);
      }
      ctx.stroke();

      // The bright lower edge.
      ctx.strokeStyle = colorWithAlpha(color, Math.min(0.5, 0.22 + roleEnergy * 0.18 + pulse * 0.1));
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < count; i += 1) {
        const x = i * step;
        const fade = Math.pow(Math.sin(Math.PI * (x / width)), 1.5);
        if (fade < 0.02) continue;
        if (i === 0) ctx.moveTo(x, base[i]);
        else ctx.lineTo(x, base[i]);
      }
      ctx.stroke();
    }
    ctx.restore();

    drawAlbumDisc(params);
  },
};
