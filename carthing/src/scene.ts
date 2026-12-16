// Draws the nebula, the chosen look, the cover and the light rings. Kept cheap
// for the Car Thing: glows and clouds are pre-drawn images, and the music is
// smoothed here once for every look.
import { css, DEFAULT_PALETTE, hsl, hueOf, type Palette, type RGB } from "./palette";
import { Nebula } from "./nebula";
import { DRAW, type LookId, type LookState } from "./looks";
import { drawRecord, drawSheen } from "./record";

export interface Frame {
  s: number[];
  br: number;
  lo: number;
  e: number;
  f: number;
  rl: number;
  pl: number;
  ph: number;
  bp: number;
  bpm: number;
  lk: 0 | 1;
  si: 0 | 1;
}

export const FLAG = { beat: 1, downbeat: 2, ring: 4, ringDown: 8, hit: 16, climax: 32 };

interface Layout {
  x: number;
  y: number;
  r: number;
}
export const LAYOUTS: Record<"now" | "visual", Layout> = {
  now: { x: 190, y: 240, r: 158 },
  visual: { x: 400, y: 240, r: 118 },
};
const RPM = 20; // slower than a real 33⅓, so the cover stays readable
// The looks centre on the screen, whatever the record does.
const LOOK = { x: 400, y: 240, r: 100 };
const BANDS = 25;
const RAVE_MS = 9000;

function sprite(color: RGB, size = 256): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, css(color, 0.9));
  g.addColorStop(0.35, css(color, 0.42));
  g.addColorStop(0.7, css(color, 0.1));
  g.addColorStop(1, css(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class Scene {
  private ctx: CanvasRenderingContext2D;
  // Soft things (clouds, curtains, glows) are drawn at half resolution and
  // scaled up once: the Car Thing can't fill the full screen many times a frame.
  private softCanvas: HTMLCanvasElement;
  private soft: CanvasRenderingContext2D;
  private palette: Palette = DEFAULT_PALETTE;
  private record = drawRecord(null, DEFAULT_PALETTE.accent, "");
  private sheen = drawSheen();
  private angle = 0;
  private spin = 0;
  private playing = false;
  private aura = sprite(DEFAULT_PALETTE.accent);
  private prism: HTMLCanvasElement[] = [];
  private nebula = new Nebula();
  look: LookId = "veil";

  private layout: Layout = { ...LAYOUTS.now };
  private target: Layout = LAYOUTS.now;
  private dim = 0.5;

  // The music, smoothed.
  private fast = new Float32Array(BANDS);
  private spectrum = new Float32Array(BANDS);
  private low = 0;
  private mids = 0;
  private highs = 0;
  private breath = 0;
  private pulse = 0;
  private bar = 0;
  private raveAt = -1e9;
  private volume = { value: 0.5, shownAt: -1e9 };
  private lastFrameAt = -1e9;
  private last = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.softCanvas = document.createElement("canvas");
    this.softCanvas.width = 400;
    this.softCanvas.height = 240;
    this.soft = this.softCanvas.getContext("2d", { alpha: false })!;
    this.soft.setTransform(0.5, 0, 0, 0.5, 0, 0);
    this.nebula.setColors(DEFAULT_PALETTE.vivid);
  }

  setMode(mode: "now" | "visual") {
    this.target = LAYOUTS[mode];
  }

  /** 1 when something's playing, lower when idle or offline. */
  setPresence(level: number) {
    this.dim = level;
  }

  setPlaying(playing: boolean) {
    this.playing = playing;
  }

  setSong(art: HTMLImageElement | null, palette: Palette, key: string) {
    this.palette = palette;
    this.record = drawRecord(art, palette.accent, key);
    this.aura = sprite(palette.vivid[0]);
    this.nebula.setColors(palette.vivid);
    const h = hueOf(palette.accent);
    // Saturated and mid-light, so overlapping blooms mix into colour, not white.
    this.prism = [h, h + 120, h + 220].map((hue) => sprite(hsl(hue, 0.95, 0.5), 128));
  }

  showVolume(value: number) {
    this.volume = { value: Math.max(0, Math.min(1, value)), shownAt: performance.now() };
  }

  push(frame: Frame) {
    const now = performance.now();
    this.lastFrameAt = now;
    for (let i = 0; i < BANDS; i++) this.fast[i] = (frame.s[i] || 0) / 100;
    this.breath = frame.br;
    if (frame.f & FLAG.hit) this.pulse = Math.max(this.pulse, 0.55 + frame.pl * 0.45);
    if (frame.f & FLAG.downbeat) this.bar = 1;
    if (frame.f & FLAG.climax) this.raveAt = now;
  }

  /** Trigger the climax look by hand (demo mode). */
  rave() {
    this.raveAt = performance.now();
  }

  draw() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const ctx = this.ctx;
    const t = now / 1000;
    const dms = dt * 1000;

    // Smooth the spectrum (rise fast, settle slowly); fall to rest when the
    // music stops arriving.
    if (now - this.lastFrameAt > 500) {
      this.fast.fill(0);
      this.breath *= 0.92;
    }
    const up = 1 - Math.exp(-dms / 90);
    const down = 1 - Math.exp(-dms / 500);
    let lo = 0;
    let mi = 0;
    let hi = 0;
    for (let i = 0; i < BANDS; i++) {
      const v = this.fast[i];
      this.spectrum[i] += (v - this.spectrum[i]) * (v > this.spectrum[i] ? up : down);
      if (i < 6) lo += this.spectrum[i] / 6;
      else if (i < 16) mi += this.spectrum[i] / 10;
      else hi += this.spectrum[i] / 9;
    }
    this.low = lo;
    this.mids = mi;
    this.highs = hi;
    this.pulse *= Math.pow(0.02, dt); // ~0.25 s fall
    this.bar *= Math.pow(0.05, dt);

    // Glide between layouts.
    const k = 1 - Math.pow(0.0015, dt);
    this.layout.x = lerp(this.layout.x, this.target.x, k);
    this.layout.y = lerp(this.layout.y, this.target.y, k);
    this.layout.r = lerp(this.layout.r, this.target.r, k);
    const { x, y } = this.layout;
    const r = this.layout.r * (1 + this.pulse * 0.025);

    // Spin up in about a second when the music plays, wind down when it stops.
    const target = this.playing ? RPM / 60 : 0;
    this.spin += (target - this.spin) * (1 - Math.exp(-dt / (this.playing ? 0.35 : 0.55)));
    this.angle = (this.angle + this.spin * dt * Math.PI * 2) % (Math.PI * 2);

    const raveT = (now - this.raveAt) / RAVE_MS;
    const rave = raveT >= 0 && raveT < 1 ? Math.sin(Math.min(1, raveT * 6) * Math.PI * 0.5) * (1 - raveT * raveT) : 0;

    const soft = this.soft;
    soft.globalCompositeOperation = "source-over";
    soft.globalAlpha = 1;
    soft.fillStyle = "#08070c";
    soft.fillRect(0, 0, 800, 480);
    this.nebula.draw(soft, t, this.low, this.highs, this.dim);

    const state: LookState = {
      ctx,
      soft,
      stretch: 1.3,
      vx: LOOK.x,
      now,
      t,
      dt,
      x: LOOK.x,
      y: LOOK.y,
      r: LOOK.r,
      spectrum: this.spectrum,
      low: this.low,
      mids: this.mids,
      highs: this.highs,
      breath: this.breath,
      pulse: this.pulse,
      bar: this.bar,
      vivid: this.palette.vivid,
      glow: this.palette.glow,
      dim: this.dim,
    };
    const look = DRAW[this.look];
    look.soft(state);

    // Aura behind the cover: breathes with the bass.
    soft.globalCompositeOperation = "screen";
    const auraR = r * (1.25 + this.breath * 0.35 + rave * 0.3);
    soft.globalAlpha = (0.09 + this.breath * 0.2 + rave * 0.16) * this.dim;
    soft.drawImage(this.aura, x - auraR, y - auraR, auraR * 2, auraR * 2);

    // Climax: three hues bloom from the cover and turn slowly.
    if (rave > 0 && this.prism.length) {
      for (let i = 0; i < 3; i++) {
        const a = t * 0.6 + (i * Math.PI * 2) / 3;
        const pr = r * (2 + 0.3 * Math.sin(t * 1.3 + i));
        soft.globalAlpha = rave * 0.7 * this.dim;
        soft.drawImage(this.prism[i], x + Math.cos(a) * r * 0.8 - pr, y + Math.sin(a) * r * 0.8 - pr, pr * 2, pr * 2);
      }
    }
    soft.globalCompositeOperation = "source-over";
    soft.globalAlpha = 1;

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(this.softCanvas, 0, 0, 800, 480);
    look.sharp(state);

    // The record: a soft shadow, the turning record, then the fixed light.
    ctx.globalAlpha = 0.6 + 0.4 * this.dim;
    const shadow = ctx.createRadialGradient(x, y + r * 0.03, r * 0.94, x, y + r * 0.03, r * 1.08);
    shadow.addColorStop(0, "rgba(0,0,0,0.35)");
    shadow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = shadow;
    ctx.fillRect(x - r * 1.1, y - r * 1.1, r * 2.2, r * 2.2);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(this.angle);
    ctx.drawImage(this.record, -r, -r, r * 2, r * 2);
    ctx.restore();
    ctx.drawImage(this.sheen, x - r, y - r, r * 2, r * 2);

    // Volume: a bright arc around the cover while the dial turns.
    const since = (now - this.volume.shownAt) / 1000;
    if (since < 1.6) {
      const fade = since < 1.1 ? 1 : 1 - (since - 1.1) / 0.5;
      ctx.globalAlpha = 0.25 * fade;
      ctx.strokeStyle = "#f4f1ec";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, r + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = fade;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(x, y, r + 8, -Math.PI / 2, -Math.PI / 2 + this.volume.value * Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.78 * fade;
      ctx.fillStyle = "#0b0a10";
      ctx.beginPath();
      ctx.arc(x, y, 36, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = fade;
      ctx.font = "500 22px Geist, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f4f1ec";
      ctx.fillText(`${Math.round(this.volume.value * 100)}`, x, y + 1);
    }
    ctx.globalAlpha = 1;
  }
}
