// The looks, ported from the desktop app and trimmed for the Car Thing:
// Veil (aurora curtains) and Orbit (three orbits of light).
import { css, type RGB } from "./palette";

export type LookId = "veil" | "orbit";
export const LOOKS: LookId[] = ["veil", "orbit"];
export const LOOK_NAMES: Record<LookId, string> = { veil: "Veil", orbit: "Orbit" };

export interface LookState {
  /** Full resolution: sharp lines and points. */
  ctx: CanvasRenderingContext2D;
  /** Half resolution, same coordinates: soft fills and glows. Drawn first. */
  soft: CanvasRenderingContext2D;
  /** How far the look reaches sideways (1 = round), and where its centre of interest sits. */
  stretch: number;
  vx: number;
  now: number;
  t: number;
  dt: number;
  /** Where the look centres, and its scale. */
  x: number;
  y: number;
  r: number;
  /** Slow spectrum, 25 bands 0-1, bass first. */
  spectrum: Float32Array;
  low: number;
  mids: number;
  highs: number;
  breath: number;
  /** Bass hit envelope, 0-1. */
  pulse: number;
  /** First beat of the bar, decaying 0-1. */
  bar: number;
  /** Rich colours for gas and curtains; pale ones for lines and bodies. */
  vivid: RGB[];
  glow: RGB[];
  dim: number;
}

const sample = (spectrum: Float32Array, p: number) => {
  const pos = Math.max(0, Math.min(1, p)) * (spectrum.length - 1);
  const i = Math.floor(pos);
  const m = pos - i;
  return spectrum[i] * (1 - m) + spectrum[Math.min(spectrum.length - 1, i + 1)] * m;
};

function follower(riseMs: number, fallMs: number) {
  let value = 0;
  return (target: number, dtMs: number) => {
    const tau = target > value ? riseMs : fallMs;
    value += (target - value) * (1 - Math.exp(-dtMs / tau));
    return value;
  };
}

// ---------------------------------------------------------------- Veil

const CURTAINS = [
  { offset: 0.1, height: 0.36, color: 1, speed: 0.07, phase: 0.4, role: "low" as const },
  { offset: 0.02, height: 0.3, color: 0, speed: -0.05, phase: 2.2, role: "mids" as const },
  { offset: -0.06, height: 0.24, color: 2, speed: 0.09, phase: 4.1, role: "highs" as const },
];
const veilLift = follower(70, 420);
const VEIL_STEP = 10;
const VEIL_COUNT = Math.ceil(800 / VEIL_STEP) + 1;
const veilBase = CURTAINS.map(() => new Float32Array(VEIL_COUNT));
const veilEdge = CURTAINS.map(() => ({ alpha: 0, color: [0, 0, 0] as RGB }));

function softVeil(s: LookState) {
  const ctx = s.soft;
  const { t } = s;
  const W = 800;
  const H = 480;
  const pulse = veilLift(s.pulse, s.dt * 1000);
  const step = VEIL_STEP;
  const count = VEIL_COUNT;
  const top = new Float32Array(count);
  ctx.globalCompositeOperation = "screen";
  CURTAINS.forEach((c, ci) => {
    const base = veilBase[ci];
    const color = s.vivid[c.color];
    const role = c.role === "low" ? s.low : c.role === "mids" ? s.mids : s.highs;
    const baseY = s.y + c.offset * H;
    const maxH = c.height * H;
    for (let i = 0; i < count; i++) {
      const x = i * step;
      const u = x / W;
      const fromCenter = Math.min(1, Math.abs(x - s.vx) / (W * 0.55));
      const band = sample(s.spectrum, fromCenter);
      const edge = Math.pow(Math.sin(Math.PI * u), 0.7);
      const sway =
        Math.sin(u * 5.1 + t * c.speed * 6 + c.phase) * 0.045 + Math.sin(u * 11.3 - t * c.speed * 9 + c.phase * 2) * 0.015;
      const y = baseY + sway * H;
      base[i] = y;
      top[i] = y - maxH * edge * (0.25 + 0.6 * band + 0.2 * role + 0.14 * pulse);
    }
    const strength = Math.min(0.32, 0.15 + role * 0.12 + pulse * 0.06) * s.dim;
    const g = ctx.createLinearGradient(0, baseY + 0.03 * H, 0, baseY - maxH);
    g.addColorStop(0, css(color, 0));
    g.addColorStop(0.08, css(color, strength));
    g.addColorStop(0.45, css(color, strength * 0.35));
    g.addColorStop(1, css(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, base[0]);
    for (let i = 1; i < count; i++) ctx.lineTo(i * step, base[i] + 8);
    for (let i = count - 1; i >= 0; i--) ctx.lineTo(i * step, top[i]);
    ctx.closePath();
    ctx.fill();

    // Rays drifting through the curtain.
    ctx.strokeStyle = css(color, (0.045 + s.highs * 0.06 + pulse * 0.025) * s.dim);
    ctx.lineWidth = 2;
    ctx.beginPath();
    const drift = (t * c.speed * 40) % 11;
    for (let i = 0; i < count; i += 2) {
      const x = i * step + drift;
      const k = Math.min(count - 1, Math.round(x / step));
      const reach = 0.55 + 0.45 * Math.sin(i * 1.7 + c.phase);
      ctx.moveTo(x, base[k]);
      ctx.lineTo(x, base[k] - (base[k] - top[k]) * reach);
    }
    ctx.stroke();

    veilEdge[ci].alpha = Math.min(0.55, 0.24 + role * 0.18 + pulse * 0.1) * s.dim;
    veilEdge[ci].color = color;
  });
  ctx.globalCompositeOperation = "source-over";
}

/** The bright lower edge of each curtain, drawn sharp. */
function sharpVeil(s: LookState) {
  const ctx = s.ctx;
  ctx.globalCompositeOperation = "screen";
  ctx.lineWidth = 1.3;
  CURTAINS.forEach((_, ci) => {
    const base = veilBase[ci];
    ctx.strokeStyle = css(veilEdge[ci].color, veilEdge[ci].alpha);
    ctx.beginPath();
    for (let i = 1; i < VEIL_COUNT - 1; i++) {
      if (i === 1) ctx.moveTo(i * VEIL_STEP, base[i]);
      else ctx.lineTo(i * VEIL_STEP, base[i]);
    }
    ctx.stroke();
  });
  ctx.globalCompositeOperation = "source-over";
}

// ---------------------------------------------------------------- Orbit

const phases = [0.3, 2.1, 4.4];

function orbitPoint(cx: number, cy: number, rx: number, ry: number, rot: number, a: number) {
  const ex = Math.cos(a) * rx;
  const ey = Math.sin(a) * ry;
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  return { x: cx + ex * c - ey * sn, y: cy + ex * sn + ey * c, depth: (Math.sin(a) + 1) / 2 };
}

interface OrbitRing {
  rx: number;
  ry: number;
  rot: number;
  dir: number;
  energy: number;
}
const orbitRings: OrbitRing[] = [0, 1, 2].map(() => ({ rx: 0, ry: 0, rot: 0, dir: 1, energy: 0 }));

function softOrbit(s: LookState) {
  const ctx = s.soft;
  const { t, dt } = s;
  const energies = [s.low, s.mids, s.highs];
  const baseRadius = Math.max(s.r + 84, 150);
  ctx.globalCompositeOperation = "screen";
  for (let orbit = 0; orbit < 3; orbit++) {
    const energy = energies[orbit];
    const dir = orbit === 1 ? -1 : 1;
    phases[orbit] += dir * (0.16 + orbit * 0.06 + energy * 0.26 + s.pulse * 0.08) * dt;
    const swell = orbit === 0 ? s.breath * 26 + s.low * 7 + s.pulse * 13 : s.breath * 10 + s.low * 3 + s.pulse * 5;
    const round = baseRadius * (0.8 + orbit * 0.3) + swell + energy * 14;
    const ry = round * (0.42 + orbit * 0.07 + s.mids * (orbit === 1 ? 0.1 : 0.04));
    const rx = round * s.stretch;
    const rot = -0.66 + orbit * 0.59 + Math.sin(t * 0.05 + orbit * 1.4) * 0.035 + (s.mids - 0.4) * (orbit - 1) * 0.12;
    orbitRings[orbit] = { rx, ry, rot, dir, energy };

    const bodies = orbit === 0 ? 1 : orbit === 1 ? 2 : 3;
    for (let b = 0; b < bodies; b++) {
      const angle = phases[orbit] + (b / bodies) * Math.PI * 2;
      const p = orbitPoint(s.x, s.y, rx, ry, rot, angle);
      const color = s.glow[(orbit + b) % 3];
      const size = 2.4 + orbit * 0.4 + energy * 3 + p.depth * 1.3 + (orbit === 0 ? s.pulse * 2.2 : 0);
      const bright = (0.65 + p.depth * 0.35) * s.dim;
      const bloom = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, size * 4.5);
      bloom.addColorStop(0, css(color, 0.5 * bright));
      bloom.addColorStop(0.35, css(color, 0.16 * bright));
      bloom.addColorStop(1, css(color, 0));
      ctx.fillStyle = bloom;
      ctx.fillRect(p.x - size * 4.5, p.y - size * 4.5, size * 9, size * 9);
    }
  }
  ctx.globalCompositeOperation = "source-over";
}

/** Orbit lines, comet tails and the bright cores, drawn sharp. */
function sharpOrbit(s: LookState) {
  const ctx = s.ctx;
  ctx.globalCompositeOperation = "screen";
  ctx.lineCap = "round";
  for (let orbit = 0; orbit < 3; orbit++) {
    const { rx, ry, rot, dir, energy } = orbitRings[orbit];
    ctx.strokeStyle = css(s.glow[orbit], (0.09 + energy * 0.2 + s.bar * 0.22) * s.dim);
    ctx.lineWidth = 0.9 + energy * 0.7;
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, rx, ry, rot, 0, Math.PI * 2);
    ctx.stroke();

    const bodies = orbit === 0 ? 1 : orbit === 1 ? 2 : 3;
    for (let b = 0; b < bodies; b++) {
      const angle = phases[orbit] + (b / bodies) * Math.PI * 2;
      const p = orbitPoint(s.x, s.y, rx, ry, rot, angle);
      const color = s.glow[(orbit + b) % 3];
      const size = 2.4 + orbit * 0.4 + energy * 3 + p.depth * 1.3 + (orbit === 0 ? s.pulse * 2.2 : 0);

      // Comet tail.
      const tail = 0.32 + s.highs * 0.42 + energy * 0.18;
      const steps = 8;
      const end = orbitPoint(s.x, s.y, rx, ry, rot, angle - dir * tail);
      const fade = ctx.createLinearGradient(p.x, p.y, end.x, end.y);
      fade.addColorStop(0, css(color, (0.4 + energy * 0.3) * s.dim));
      fade.addColorStop(1, css(color, 0));
      ctx.strokeStyle = fade;
      ctx.lineWidth = Math.max(1, size * 0.75);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      for (let k = 1; k <= steps; k++) {
        const q = orbitPoint(s.x, s.y, rx, ry, rot, angle - (dir * k * tail) / steps);
        ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();

      const bright = (0.65 + p.depth * 0.35) * s.dim;
      ctx.fillStyle = `rgba(255,252,246,${(0.92 * bright).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, size * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalCompositeOperation = "source-over";
}

type Pass = (s: LookState) => void;
export const DRAW: Record<LookId, { soft: Pass; sharp: Pass }> = {
  veil: { soft: softVeil, sharp: sharpVeil },
  orbit: { soft: softOrbit, sharp: sharpOrbit },
};
