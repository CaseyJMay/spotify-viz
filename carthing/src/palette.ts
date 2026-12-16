// Album colours, picked from the cover on the Car Thing itself.
export type RGB = [number, number, number];

export interface Palette {
  /** The cover's most vivid colour, lifted so it glows on black. */
  accent: RGB;
  /** A second colour from the cover, or the accent's neighbour. */
  second: RGB;
  /** A pale version of the accent, for lines and the progress bar. */
  light: RGB;
  /** Three rich colours for gas and curtains: saturated, never pale, so overlaps stay coloured. */
  vivid: RGB[];
  /** Three pale colours for lines and glowing bodies. */
  glow: RGB[];
}

function family(h1: number, h2: number, sat: number) {
  const h3 = h2 + (((h2 - h1 + 540) % 360) - 180 > 0 ? 50 : -50);
  return {
    vivid: [hsl(h1, sat, 0.52), hsl(h2, Math.max(0.5, sat - 0.05), 0.5), hsl(h3, Math.max(0.5, sat - 0.1), 0.5)],
    glow: [hsl(h1, 0.85, 0.8), hsl(h2, 0.8, 0.8), hsl(h3, 0.75, 0.82)],
  };
}

export const DEFAULT_PALETTE: Palette = {
  accent: [196, 120, 255],
  second: [255, 140, 190],
  light: [255, 214, 232],
  ...family(275, 335, 0.8),
};

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hsl(h: number, s: number, l: number): RGB {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

export const css = ([r, g, b]: RGB, a = 1) => `rgba(${r},${g},${b},${a})`;

export function hueOf(c: RGB): number {
  return rgbToHsl(c)[0];
}

/** Pick colours from a loaded cover image. */
export function extractPalette(img: HTMLImageElement): Palette {
  const size = 24;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return DEFAULT_PALETTE;
  ctx.drawImage(img, 0, 0, size, size);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, size, size).data;
  } catch {
    return DEFAULT_PALETTE; // a cross-origin image
  }
  // Weight each pixel by how vivid it is, and bucket by hue.
  const bins = new Array(12).fill(0).map(() => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const c: RGB = [data[i], data[i + 1], data[i + 2]];
    const [h, s, l] = rgbToHsl(c);
    const w = s * s * (1 - Math.abs(l - 0.5) * 1.6);
    if (w <= 0.02) continue;
    const bin = bins[Math.floor(h / 30) % 12];
    bin.w += w;
    bin.r += c[0] * w;
    bin.g += c[1] * w;
    bin.b += c[2] * w;
  }
  const ranked = bins
    .map((bin, i) => ({ ...bin, i }))
    .filter((bin) => bin.w > 0.4)
    .sort((a, b) => b.w - a.w);
  if (!ranked.length) {
    // A black-and-white cover: keep it quiet and cool.
    return { accent: [170, 178, 210], second: [120, 128, 170], light: [226, 228, 240], ...family(228, 250, 0.3) };
  }
  const avg = (bin: (typeof ranked)[number]): RGB => [bin.r / bin.w, bin.g / bin.w, bin.b / bin.w];
  const [h1, s1] = rgbToHsl(avg(ranked[0]));
  const other = ranked.find((bin) => Math.min(Math.abs(bin.i - ranked[0].i), 12 - Math.abs(bin.i - ranked[0].i)) >= 2);
  const h2 = other ? rgbToHsl(avg(other))[0] : h1 + 38;
  const sat = Math.max(0.62, Math.min(0.95, s1 + 0.15));
  return {
    accent: hsl(h1, sat, 0.62),
    second: hsl(h2, Math.max(0.55, sat - 0.1), 0.6),
    light: hsl(h1, 0.85, 0.85),
    ...family(h1, h2, sat),
  };
}
