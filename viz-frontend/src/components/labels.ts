// Display names and small glyphs for the visual styles and atmospheres.
// IDs stay as they are in the visualizer/background registries.

export const VISUAL_LABELS: Record<string, { name: string; glyph: string }> = {
  fluidShapes: { name: "Bloom", glyph: "M50 7c13 0 21 6 21 15s-9 16-21 15-22-5-21-15 8-15 21-15z" },
  auroraRibbons: { name: "Veil", glyph: "M6 28c14-18 24 10 44-6s30 4 44-10M6 36c14-14 26 8 44-4s30 6 44-6" },
  topographicEchoes: { name: "Contour", glyph: "M42 22a8 8 0 1 0 16 0a8 8 0 1 0-16 0M32 22a18 17 0 1 0 36 0a18 17 0 1 0-36 0" },
  orbitalSystem: { name: "Orbit", glyph: "M20 22a30 10 0 1 0 60 0a30 10 0 1 0-60 0M46 22a4 4 0 1 0 8 0a4 4 0 1 0-8 0M75 15a2 2 0 1 0 4 0a2 2 0 1 0-4 0" },
  spectrumCascade: { name: "Cascade", glyph: "M14 38v-8M24 38v-18M34 38v-26M44 38v-14M54 38v-30M64 38v-20M74 38v-10M84 38v-16" },
  radialBars: { name: "Halo", glyph: "M50 5v7M62 8l-3 6M71 16l-6 4M38 8l3 6M29 16l6 4M74 28h-7M26 28h7M44 26a6 6 0 1 0 12 0a6 6 0 1 0-12 0" },
  lineWave: { name: "Ribbon", glyph: "M8 24c10-16 18 16 28 0s18-16 28 0 18 16 28 0" },
};

export const ATMOSPHERE_LABELS: Record<string, string> = {
  chromaticAtmosphere: "Album glow",
  albumDreamscape: "Dreamscape",
  liquidLight: "Liquid light",
  deepSpace: "Deep space",
};

export function visualName(id: string, fallback: string): string {
  return VISUAL_LABELS[id]?.name ?? fallback;
}

/** A light, glowing version of an album colour for accents on the dark ground. */
export function luminous(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  let r: number, g: number, b: number;
  const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const hex = color.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  if (rgb) [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  else if (hex) [r, g, b] = [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
  else return fallback;
  // Boost saturation a little, then lift towards white so it reads as light.
  const avg = (r + g + b) / 3;
  const sat = (c: number) => Math.max(0, Math.min(255, avg + (c - avg) * 1.4));
  const lift = (c: number) => Math.round(sat(c) + (255 - sat(c)) * 0.55);
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}
