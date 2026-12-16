// The nebula background, ported from the desktop app: slow clouds of gas in
// the album's colours over a fine star field. Every layer is drawn once (per
// song for the clouds) so each frame is a handful of scaled images.
import type { RGB } from "./palette";

export function hash(value: number): number {
  const x = Math.sin(value * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

function valueNoise(seed: number): (x: number, y: number) => number {
  const grid = 64;
  const values = new Float32Array(grid * grid);
  for (let i = 0; i < values.length; i++) values[i] = hash(i * 1.37 + seed * 101.3);
  const at = (x: number, y: number) => values[(((y % grid) + grid) % grid) * grid + (((x % grid) + grid) % grid)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = smooth(x - xi);
    const ty = smooth(y - yi);
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

/** One cloud of gas in one colour: fractal noise, domain-warped into wisps. */
function buildLayer([r, g, b]: RGB, seed: number, size = 112): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const noise = valueNoise(seed);
  const fbm = (x: number, y: number) => {
    let n = 0;
    let amp = 0.5;
    let f = 1;
    for (let o = 0; o < 4; o++) {
      n += noise(x * f + o * 13.1, y * f - o * 7.7) * amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return n / 0.94;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 4;
      const v = (y / size) * 4;
      const wx = fbm(u + 3.7, v - 1.2);
      const wy = fbm(u - 5.1, v + 8.3);
      const n = fbm(u + wx * 1.8, v + wy * 1.8);
      const dx = x / size - 0.5;
      const dy = y / size - 0.5;
      const edge = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.05);
      const density = Math.pow(Math.max(0, n - 0.38) / 0.62, 1.35) * edge * edge;
      const i = (y * size + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = Math.round(Math.min(1, density * 2.2) * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function buildStars(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 200; i++) {
    const depth = hash(i + 71);
    const x = hash(i * 3.1) * w;
    const y = hash(i * 7.7 + 2) * h;
    const bright = depth > 0.94;
    if (bright) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 4);
      glow.addColorStop(0, "rgba(255,252,245,0.4)");
      glow.addColorStop(1, "rgba(255,252,245,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(x - 4, y - 4, 8, 8);
    }
    ctx.fillStyle = `rgba(255,252,245,${(0.16 + depth * 0.5).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, bright ? 0.9 : 0.4 + depth * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

function buildVignette(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62);
  g.addColorStop(0, "rgba(8,7,12,0)");
  g.addColorStop(1, "rgba(8,7,12,0.62)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

// Drawn into the scene's half-resolution soft layer: the stars and vignette are
// built at that size and drawn 1:1.
export class Nebula {
  private layers: HTMLCanvasElement[] = [];
  private stars = buildStars(400, 240);
  private vignette = buildVignette(400, 240);

  setColors(colors: RGB[]) {
    this.layers = colors.slice(0, 3).map((c, i) => buildLayer(c, i + 1));
  }

  draw(ctx: CanvasRenderingContext2D, t: number, bass: number, highs: number, dim: number) {
    ctx.globalCompositeOperation = "screen";
    const size = 800;
    this.layers.forEach((layer, i) => {
      const scale = size * (1.25 + i * 0.22) * (1 + bass * 0.035);
      const angle = t * (0.006 + i * 0.003) * (i % 2 ? -1 : 1) + i * 2.1;
      const x = 800 * (0.5 + Math.sin(t * 0.013 + i * 2) * 0.12);
      const y = 480 * (0.5 + Math.cos(t * 0.011 + i * 1.3) * 0.1);
      ctx.globalAlpha = (0.62 - i * 0.12) * (0.78 + bass * 0.4) * dim;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(layer, -scale / 2, -scale / 2, scale, scale);
      ctx.restore();
    });
    ctx.globalAlpha = (0.75 + highs * 0.3) * dim;
    ctx.drawImage(this.stars, 0, 0, 800, 480);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(this.vignette, 0, 0, 800, 480);
  }
}
