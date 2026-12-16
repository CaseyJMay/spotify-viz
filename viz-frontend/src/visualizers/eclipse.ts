import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { colorWithAlpha, createFollower, drawAlbumDisc, vividColor } from "./visualizerUtils";

// Eclipse: the record is the moon in a total eclipse. A soft corona streams out
// from its edge, its long plumes following the spectrum around the rim and
// flaring with each bass note; a thin bright chromosphere hugs the edge, and the
// first beat of a bar can light a "diamond ring" bead on the rim.
//
// Everything is drawn small on an offscreen canvas and scaled up, so the plumes
// read as glowing gas rather than lines.

const PLUMES = 150;
const SCALE = 0.2; // offscreen resolution relative to the screen

let layer: HTMLCanvasElement | null = null;
let bloom: HTMLCanvasElement | null = null;
const plumeLevel = Array.from({ length: PLUMES }, () => createFollower(90, 900));
const plumeSeed = Array.from({ length: PLUMES }, (_, i) => {
  const x = Math.sin(i * 91.7 + 3.1) * 43758.5453;
  return x - Math.floor(x);
});
let bead = { at: -1e9, angle: 0 };
const flare = createFollower(40, 700);

function surface(existing: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement {
  const c = existing || document.createElement("canvas");
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

/** The spectrum sampled around the rim: bass at the top and bottom, treble at the sides. */
function rimLevel(spectrum: number[], angle: number): number {
  const folded = Math.abs(Math.cos(angle)); // 1 at top/bottom, 0 at the sides
  const position = (1 - folded) * (spectrum.length - 1) * 0.8;
  const i = Math.floor(position);
  const t = position - i;
  return (spectrum[i] || 0) * (1 - t) + (spectrum[i + 1] || 0) * t;
}

export const eclipseVisualizer: Visualizer = {
  name: "Eclipse",
  description: "A soft corona streaming from the record, flaring with the music",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const now = performance.now();
    const time = now / 1000;
    const w = Math.max(64, Math.round(canvas.width * SCALE));
    const h = Math.max(64, Math.round(canvas.height * SCALE));
    layer = surface(layer, w, h);
    bloom = surface(bloom, Math.round(w / 3), Math.round(h / 3));
    const g = layer.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = "lighter";

    const cx = w / 2;
    const cy = h / 2;
    const r = ALBUM_RADIUS * 1.04 * SCALE;
    const breath = music.breath;
    const glow = flare(Math.max(breath, music.pulse.value * 0.7), now);
    const inner = vividColor(gradientColors, 0);
    const outer = vividColor(gradientColors, 1);
    const accent = vividColor(gradientColors, 2);

    // Plumes: long, faint and slowly turning; each follows its part of the
    // spectrum, rising fast and settling slowly.
    const turn = time * 0.035;
    for (let i = 0; i < PLUMES; i++) {
      const seed = plumeSeed[i];
      const angle = (i / PLUMES) * Math.PI * 2 + turn + Math.sin(time * 0.21 + seed * 12) * 0.03;
      const level = plumeLevel[i](rimLevel(music.spectrum, angle - turn), now);
      const shimmer = 0.75 + 0.25 * Math.sin(time * (0.4 + seed * 0.5) + seed * 40);
      const length = r * (0.15 + seed * 0.3 + level * (0.6 + seed * 0.5) * shimmer + glow * 0.25);
      const bend = Math.sin(time * 0.17 + seed * 20) * 0.22;
      const x0 = cx + Math.cos(angle) * r * 0.96;
      const y0 = cy + Math.sin(angle) * r * 0.96;
      const x1 = cx + Math.cos(angle + bend * 0.35) * (r + length);
      const y1 = cy + Math.sin(angle + bend * 0.35) * (r + length);
      const mx = cx + Math.cos(angle + bend * 0.15) * (r + length * 0.5);
      const my = cy + Math.sin(angle + bend * 0.15) * (r + length * 0.5);
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      const color = seed > 0.66 ? accent : seed > 0.33 ? outer : inner;
      grad.addColorStop(0, colorWithAlpha(color, 0.09 + level * 0.16 + glow * 0.08));
      grad.addColorStop(0.3, colorWithAlpha(color, 0.035 + level * 0.06));
      grad.addColorStop(1, colorWithAlpha(color, 0));
      g.strokeStyle = grad;
      g.lineWidth = 1.6 + seed * 2.2 + level * 1.4;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x0, y0);
      g.quadraticCurveTo(mx, my, x1, y1);
      g.stroke();
    }

    // Inner corona: a bright, even glow just outside the disc.
    const halo = g.createRadialGradient(cx, cy, r * 0.94, cx, cy, r * (1.55 + glow * 0.35));
    halo.addColorStop(0, colorWithAlpha(inner, 0.32 + glow * 0.22));
    halo.addColorStop(0.2, colorWithAlpha(inner, 0.1 + glow * 0.1));
    halo.addColorStop(1, colorWithAlpha(outer, 0));
    g.fillStyle = halo;
    g.fillRect(0, 0, w, h);

    // Diamond ring: on the first beat of a bar, sometimes, a bead flares on the rim.
    if (music.pulse.fired && music.pulse.downbeat && now - bead.at > 3200) {
      bead = { at: now, angle: -Math.PI / 2 + (Math.random() - 0.5) * 2.4 };
    }
    const beadAge = (now - bead.at) / 1400;
    if (beadAge < 1) {
      const strength = Math.sin(Math.min(1, beadAge * 6) * Math.PI / 2) * (1 - beadAge) * (1 - beadAge);
      const bx = cx + Math.cos(bead.angle) * r;
      const by = cy + Math.sin(bead.angle) * r;
      const b = g.createRadialGradient(bx, by, 0, bx, by, r * 0.55);
      b.addColorStop(0, `rgba(255, 251, 240, ${0.9 * strength})`);
      b.addColorStop(0.2, colorWithAlpha(inner, 0.45 * strength));
      b.addColorStop(1, colorWithAlpha(inner, 0));
      g.fillStyle = b;
      g.fillRect(0, 0, w, h);
    }

    // A wider, softer copy for the bloom.
    const bg = bloom.getContext("2d")!;
    bg.clearRect(0, 0, bloom.width, bloom.height);
    bg.imageSmoothingEnabled = true;
    bg.drawImage(layer, 0, 0, bloom.width, bloom.height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.globalAlpha = 0.5 + glow * 0.2;
    ctx.drawImage(bloom, 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 0.75;
    ctx.drawImage(layer, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    // The chromosphere: a thin bright line right on the edge, drawn sharp.
    const ccx = canvas.width / 2;
    const ccy = canvas.height / 2;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = colorWithAlpha(inner, 0.25 + glow * 0.3);
    ctx.lineWidth = 1.5;
    ctx.shadowColor = colorWithAlpha(inner, 0.9);
    ctx.shadowBlur = 10 + glow * 14;
    ctx.beginPath();
    ctx.arc(ccx, ccy, ALBUM_RADIUS * 1.04 + 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawAlbumDisc(params);
  },
};
