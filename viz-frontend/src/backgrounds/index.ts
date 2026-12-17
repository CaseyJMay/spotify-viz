import { Background, BackgroundParams } from "./types";
import { getMusicalScene } from "./musicalState";

const FALLBACK_COLORS = ["rgb(15, 32, 39)", "rgb(32, 58, 67)", "rgb(44, 83, 100)"];

const motionByBackground = new Map<string, { lastTime: number; distance: number }>();

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function wrap(value: number, limit: number): number {
  return ((value % limit) + limit) % limit;
}

function advanceMotion(id: string, now: number, speed: number): number {
  const previous = motionByBackground.get(id) || { lastTime: now, distance: 0 };
  const deltaSeconds = clamp((now - previous.lastTime) / 1000, 0, 0.1);
  const next = {
    lastTime: now,
    distance: previous.distance + speed * deltaSeconds,
  };
  motionByBackground.set(id, next);
  return next.distance;
}

function colorAt(colors: string[], index: number): string {
  const palette = colors.length > 0 ? colors : FALLBACK_COLORS;
  return palette[index % palette.length];
}

function withAlpha(color: string, alpha: number): string {
  const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
  const hex = color.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  if (hex) return `rgba(${parseInt(hex[1], 16)}, ${parseInt(hex[2], 16)}, ${parseInt(hex[3], 16)}, ${alpha})`;
  return color;
}

function paintPalette(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, colors: string[], alpha: number): void {
  const palette = colors.length >= 2 ? colors : FALLBACK_COLORS;
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  palette.forEach((color, index) => gradient.addColorStop(index / (palette.length - 1), color));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

/**
 * Afterglow's night: a deep violet-black, tinted (never flooded) by the
 * album's palette, so each background's own light is what shows.
 * tint: how much of the palette comes through (0-1).
 */
function paintTransitionBase(params: BackgroundParams, tint = 0.3): void {
  const { ctx, canvas, gradientColors, previousGradientColors } = params;
  const progress = clamp(params.transitionProgress);
  ctx.fillStyle = "#07060c";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  paintPalette(ctx, canvas, progress < 1 ? previousGradientColors : gradientColors, tint);
  if (progress > 0 && progress < 1) paintPalette(ctx, canvas, gradientColors, tint * progress);
}

function paintVignette(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, strength = 0.55): void {
  const radius = Math.max(canvas.width, canvas.height) * 0.72;
  const gradient = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, radius * 0.12, canvas.width / 2, canvas.height / 2, radius);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
  gradient.addColorStop(1, `rgba(0, 0, 0, ${strength})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function hash(value: number): number {
  const x = Math.sin(value * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

const chromaticAtmosphere: Background = {
  name: "Chromatic Atmosphere",
  description: "Layered album-color clouds that breathe behind the visualizer",
  draw: (params) => {
    paintTransitionBase(params, 0.16);
    const { ctx, canvas, music, song, gradientColors } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const size = Math.max(canvas.width, canvas.height);
    const sceneTime = scene.phase;
    const breath = 0.5 + Math.sin(sceneTime * 0.72) * 0.5;

    // Slow nebulae of album colour, mixed as light: where two overlap they
    // glow brighter, and each swells a little with the bass.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let index = 0; index < 4; index += 1) {
      const speed = 0.07 + index * 0.016;
      const x = canvas.width * (0.5 + Math.sin(sceneTime * speed + index * 1.9) * 0.34);
      const y = canvas.height * (0.5 + Math.cos(sceneTime * speed * 1.27 + index * 2.4) * 0.3);
      const radius = size * (0.26 + index * 0.05) * scene.depth * (1 + breath * 0.06 + energy.bass * 0.1);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, withAlpha(colorAt(gradientColors, index), 0.34 + breath * 0.06 + energy.mids * 0.1));
      glow.addColorStop(0.35, withAlpha(colorAt(gradientColors, index), 0.16 + energy.bass * 0.06));
      glow.addColorStop(0.7, withAlpha(colorAt(gradientColors, index + 1), 0.05 + energy.highs * 0.03));
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const accentX = canvas.width * (0.5 + Math.cos(scene.flowAngle) * 0.48);
    const accentY = canvas.height * (0.5 + Math.sin(scene.flowAngle) * 0.42);
    const accentRadius = size * 0.42 * scene.depth;
    const accent = ctx.createRadialGradient(accentX, accentY, 0, accentX, accentY, accentRadius);
    accent.addColorStop(0, withAlpha(colorAt(gradientColors, scene.accentIndex), scene.accentStrength * 0.45));
    accent.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    paintVignette(ctx, canvas, 0.5);
  },
};

// The album background's artwork, blurred once per cover into a small image.
// Re-blurring the full-screen art every frame was the most expensive thing any
// background did; scaled up, the small blurred copy looks the same.
const BLURRED_ART_SIZE = 160;
let blurredArt: { image: HTMLImageElement; canvas: HTMLCanvasElement } | null = null;

function blurredArtwork(image: HTMLImageElement): HTMLCanvasElement {
  if (blurredArt?.image === image) return blurredArt.canvas;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = BLURRED_ART_SIZE;
  const ctx = canvas.getContext("2d")!;
  // About 60px of blur once drawn full screen.
  ctx.filter = "blur(7px) saturate(1.5) brightness(0.85)";
  // Overdraw the edges so the blur doesn't fade them to transparent.
  const margin = BLURRED_ART_SIZE * 0.12;
  ctx.drawImage(image, -margin, -margin, BLURRED_ART_SIZE + margin * 2, BLURRED_ART_SIZE + margin * 2);
  blurredArt = { image, canvas };
  return canvas;
}

const albumDreamscape: Background = {
  name: "Album Dreamscape",
  description: "Blurred album artwork drifts and refracts behind the visualizer",
  draw: (params) => {
    paintTransitionBase(params, 0.14);
    const { ctx, canvas, music, song, gradientColors, albumImage } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const sceneTime = scene.phase;

    if (albumImage) {
      const baseScale = Math.max(
        canvas.width / albumImage.naturalWidth,
        canvas.height / albumImage.naturalHeight
      );
      const scale = baseScale * (1.12 + scene.depth * 0.04 + Math.sin(sceneTime * 0.24) * 0.035 + energy.bass * 0.025);
      const width = albumImage.naturalWidth * scale;
      const height = albumImage.naturalHeight * scale;
      const driftX = Math.sin(sceneTime * 0.11 + scene.flowAngle) * canvas.width * 0.055;
      const driftY = Math.cos(sceneTime * 0.09 + scene.flowAngle) * canvas.height * 0.055;

      ctx.save();
      ctx.translate(canvas.width / 2 + driftX, canvas.height / 2 + driftY);
      ctx.rotate(Math.sin(sceneTime * 0.08) * 0.025 + scene.flowAngle * 0.018);
      ctx.globalAlpha = 0.5 + scene.accentStrength * 0.12 + energy.mids * 0.08 + energy.highs * 0.04;
      ctx.globalCompositeOperation = "screen";
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(blurredArtwork(albumImage), -width / 2, -height / 2, width, height);
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const glowX = canvas.width * (0.5 + Math.sin(sceneTime * 0.16 + scene.flowAngle) * 0.28);
    const glowY = canvas.height * (0.5 + Math.cos(sceneTime * 0.13 + scene.flowAngle) * 0.24);
    const radius = Math.max(canvas.width, canvas.height) * (0.3 + scene.depth * 0.04 + energy.bass * 0.03);
    const glow = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, radius);
    glow.addColorStop(0, withAlpha(colorAt(gradientColors, scene.accentIndex), 0.14 + scene.accentStrength * 0.22 + energy.bass * 0.08));
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    paintVignette(ctx, canvas, 0.55);
  },
};

const liquidLight: Background = {
  name: "Liquid Light",
  description: "Wide refracted ribbons flow across the scene like underwater light",
  draw: (params) => {
    paintTransitionBase(params, 0.12);
    const { ctx, canvas, music, song, gradientColors } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const sceneTime = scene.phase;
    const breath = 0.5 + Math.sin(sceneTime * 0.55) * 0.5;

    // Four wide ribbons of light, gathered round the middle of the scene and
    // fading out toward the edges, mixed as light where they cross. Each is
    // drawn twice: a broad soft halo, then a brighter core.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";
    const ribbons = 4;
    for (let ribbon = 0; ribbon < ribbons; ribbon += 1) {
      const baseY = canvas.height * (0.5 + (ribbon - (ribbons - 1) / 2) * 0.13);
      const phase = sceneTime * (0.16 + ribbon * 0.021) + ribbon * 1.7;
      const wave = canvas.height * (0.06 + breath * 0.015 + energy.mids * 0.03);
      ctx.beginPath();
      for (let point = 0; point <= 60; point += 1) {
        const t = point / 60;
        const x = t * canvas.width;
        const flowSlope = (t - 0.5) * Math.sin(scene.flowAngle + ribbon * 0.6) * canvas.height * 0.22;
        const y = baseY + flowSlope + Math.sin(t * 7.5 + phase) * wave + Math.cos(t * 3.1 - phase * 0.7) * wave * 0.7;
        if (point === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const color = colorAt(gradientColors, ribbon === 1 ? scene.accentIndex : ribbon);
      const strength = 0.11 + breath * 0.03 + (ribbon === 1 ? scene.accentStrength * 0.08 : 0) + energy.bass * 0.06;
      const fade = ctx.createLinearGradient(0, 0, canvas.width, 0);
      fade.addColorStop(0, withAlpha(color, 0));
      fade.addColorStop(0.3, withAlpha(color, strength));
      fade.addColorStop(0.7, withAlpha(color, strength));
      fade.addColorStop(1, withAlpha(color, 0));
      const core = ctx.createLinearGradient(0, 0, canvas.width, 0);
      core.addColorStop(0.1, withAlpha(color, 0));
      core.addColorStop(0.5, withAlpha(color, strength * 1.6 + energy.highs * 0.06));
      core.addColorStop(0.9, withAlpha(color, 0));
      const width = canvas.height * (0.07 + energy.bass * 0.025);
      ctx.strokeStyle = fade;
      ctx.lineWidth = width * 2.6;
      ctx.stroke();
      ctx.strokeStyle = core;
      ctx.lineWidth = width * 0.55;
      ctx.stroke();
    }
    ctx.restore();
    paintVignette(ctx, canvas, 0.6);
  },
};

const deepSpace: Background = {
  name: "Deep Space",
  description: "A multi-depth star field drifts through subdued album-color nebulae",
  draw: (params) => {
    paintTransitionBase(params, 0.3);
    const { ctx, canvas, music, song, gradientColors } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const now = performance.now();
    const sceneTime = scene.phase;
    const size = Math.max(canvas.width, canvas.height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let cloud = 0; cloud < 3; cloud += 1) {
      const x = canvas.width * (0.18 + cloud * 0.32 + Math.sin(sceneTime * 0.045 + cloud) * 0.08);
      const y = canvas.height * (0.28 + hash(cloud + 4) * 0.45);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, size * 0.38 * scene.depth);
      const colorIndex = cloud === 2 ? scene.accentIndex : cloud;
      const accentLift = cloud === 2 ? scene.accentStrength * 0.18 : 0;
      glow.addColorStop(0, withAlpha(colorAt(gradientColors, colorIndex), 0.15 + accentLift));
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.globalCompositeOperation = "source-over";

    const travel = advanceMotion("deepSpaceTravel", now, 9.5 * scene.motionRate * scene.depth + energy.bass * 9);
    const travelAngle = scene.flowAngle * 0.55;
    const travelX = Math.cos(travelAngle) * scene.direction;
    const travelY = Math.sin(travelAngle);
    const streakStrength = clamp((energy.bass - 0.2) * 0.8);
    for (let index = 0; index < 150; index += 1) {
      const depth = 0.3 + hash(index + 31) * 0.7;
      const parallax = 0.14 + depth * depth * 1.22;
      const x = wrap(hash(index) * canvas.width + travel * parallax * travelX, canvas.width);
      const y = wrap(hash(index + 13) * canvas.height + travel * parallax * travelY + Math.sin(sceneTime * (0.025 + depth * 0.035) + index) * (3 + depth * 9), canvas.height);
      const radius = (0.45 + depth * 1.35) * scene.texture + energy.highs * depth * 0.65;
      ctx.fillStyle = withAlpha(colorAt(gradientColors, index), 0.2 + depth * 0.46 + energy.highs * 0.05);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (streakStrength > 0.01 && depth > 0.72) {
        ctx.strokeStyle = withAlpha(colorAt(gradientColors, index), streakStrength * 0.16);
        ctx.lineWidth = radius;
        ctx.beginPath();
        ctx.moveTo(x - streakStrength * 18 * depth * travelX, y - streakStrength * 18 * depth * travelY);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
    }
    ctx.restore();
    paintVignette(ctx, canvas, 0.68);
  },
};

// ---- Nebula: Deep space's cousin. Soft clouds of gas in the album's colours
// drift and turn very slowly over a fine star field; the gas brightens and
// swells a little with the bass, and the stars twinkle with the treble.

const nebulaCache = { key: "", layers: [] as HTMLCanvasElement[] };

function valueNoise(seed: number): (x: number, y: number) => number {
  const grid = 64;
  const values = new Float32Array(grid * grid);
  for (let i = 0; i < values.length; i++) values[i] = hash(i * 1.37 + seed * 101.3);
  const at = (x: number, y: number) => values[((y % grid) + grid) % grid * grid + (((x % grid) + grid) % grid)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = smooth(x - xi), ty = smooth(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

/** A tileable-enough cloud of gas in one colour: fractal noise, shaped into wisps. */
function buildNebulaLayer(color: string, seed: number, size = 200): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const image = g.createImageData(size, size);
  const noise = valueNoise(seed);
  const rgb = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const [r, gr, b] = rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : [120, 110, 180];
  // Saturate, then lift: gas should glow in colour, not grey.
  const avg = (r + gr + b) / 3;
  const top = Math.max(1, r, gr, b);
  const lift = (v: number) => Math.min(255, (avg + (v - avg) * 1.8) * Math.max(1, 200 / top) + 12);
  const fbm = (x: number, y: number) => {
    let n = 0, amp = 0.5, f = 1;
    for (let o = 0; o < 5; o++) { n += noise(x * f + o * 13.1, y * f - o * 7.7) * amp; amp *= 0.5; f *= 2.03; }
    return n / 0.97;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Large structures (about four across), domain-warped into wisps.
      const u = (x / size) * 4, v = (y / size) * 4;
      const wx = fbm(u + 3.7, v - 1.2), wy = fbm(u - 5.1, v + 8.3);
      const n = fbm(u + wx * 1.8, v + wy * 1.8);
      // Fade towards the edges so the layer has no visible border.
      const dx = x / size - 0.5, dy = y / size - 0.5;
      const edge = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.05);
      const density = Math.pow(Math.max(0, n - 0.38) / 0.62, 1.35) * edge * edge;
      const i = (y * size + x) * 4;
      image.data[i] = lift(r); image.data[i + 1] = lift(gr); image.data[i + 2] = lift(b);
      image.data[i + 3] = Math.round(Math.min(1, density * 2.2) * 255);
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

const nebula: Background = {
  name: "Nebula",
  description: "Slow clouds of gas in the album's colours, over a fine star field",
  draw: (params) => {
    paintTransitionBase(params, 0.1);
    const { ctx, canvas, music, song, gradientColors } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const time = performance.now() / 1000;
    const size = Math.max(canvas.width, canvas.height);

    const key = gradientColors.slice(0, 3).join("|");
    if (key !== nebulaCache.key) {
      nebulaCache.key = key;
      nebulaCache.layers = [0, 1, 2].map((i) => buildNebulaLayer(colorAt(gradientColors, i), i + 1));
    }

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.imageSmoothingEnabled = true;
    nebulaCache.layers.forEach((layer, i) => {
      const scale = size * (1.25 + i * 0.22) * (1 + energy.bass * 0.035);
      const angle = time * (0.006 + i * 0.003) * (i % 2 ? -1 : 1) + i * 2.1;
      const x = canvas.width * (0.5 + Math.sin(time * 0.013 + i * 2) * 0.12);
      const y = canvas.height * (0.5 + Math.cos(time * 0.011 + i * 1.3) * 0.1);
      ctx.save();
      ctx.globalAlpha = (0.62 - i * 0.12) * (0.78 + energy.bass * 0.4);
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(layer, -scale / 2, -scale / 2, scale, scale);
      ctx.restore();
    });
    ctx.globalAlpha = 1;

    // Stars: fine and many, a few bright ones with a soft glow.
    for (let index = 0; index < 220; index += 1) {
      const depth = hash(index + 71);
      const x = hash(index * 3.1) * canvas.width + Math.sin(time * 0.01 + index) * 2;
      const y = hash(index * 7.7 + 2) * canvas.height;
      const twinkle = 0.65 + 0.35 * Math.sin(time * (0.6 + depth * 1.8) + index * 4.1);
      const bright = depth > 0.94;
      const radius = bright ? 1.3 : 0.35 + depth * 0.7;
      const alpha = (0.18 + depth * 0.5) * twinkle * (0.85 + energy.highs * 0.35);
      if (bright) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 9);
        glow.addColorStop(0, `rgba(255, 252, 245, ${alpha * 0.55})`);
        glow.addColorStop(1, "rgba(255, 252, 245, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(x - 9, y - 9, 18, 18);
      }
      ctx.fillStyle = `rgba(255, 252, 245, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    paintVignette(ctx, canvas, 0.62);
  },
};

// ---- Spotlight: a dark room and one beam of light falling on the record, as if
// it were on a turntable on stage. Dust drifts in the beam and catches the light
// with the treble; the beam itself breathes with the bass.

let spotlightLayer: HTMLCanvasElement | null = null;
const motes = Array.from({ length: 110 }, (_, i) => ({
  x: hash(i * 2.3 + 1),
  y: hash(i * 5.9 + 3),
  speed: 0.004 + hash(i * 9.1) * 0.012,
  size: 0.5 + hash(i * 4.4) * 1.4,
  phase: hash(i * 6.7) * 100,
}));

const spotlight: Background = {
  name: "Spotlight",
  description: "One soft beam of light on the record, with dust drifting through it",
  draw: (params) => {
    paintTransitionBase(params, 0.06);
    const { ctx, canvas, music, song, gradientColors } = params;
    const scene = getMusicalScene(song, music);
    const { energy } = scene;
    const time = performance.now() / 1000;
    const w = canvas.width, h = canvas.height;
    const cx = w / 2, cy = h / 2;
    const tint = colorAt(gradientColors, 0);
    const sway = Math.sin(time * 0.07) * w * 0.015;
    const topHalf = w * 0.05, bottomHalf = Math.min(w * 0.36, h * 0.55);
    const sourceY = -h * 0.08;
    const floorY = h * 1.02;
    const beamPower = 0.75 + energy.bass * 0.5;

    // The beam: a cone from above, brightest at its centre line and fading
    // down. Drawn small and scaled up, so its edges are soft like real light.
    const lowW = Math.max(32, Math.round(w / 8)), lowH = Math.max(32, Math.round(h / 8));
    if (!spotlightLayer) spotlightLayer = document.createElement("canvas");
    if (spotlightLayer.width !== lowW || spotlightLayer.height !== lowH) { spotlightLayer.width = lowW; spotlightLayer.height = lowH; }
    const beam = spotlightLayer.getContext("2d")!;
    beam.setTransform(1, 0, 0, 1, 0, 0);
    beam.clearRect(0, 0, lowW, lowH);
    beam.setTransform(lowW / w, 0, 0, lowH / h, 0, 0);
    beam.save();
    beam.globalCompositeOperation = "lighter";
    beam.beginPath();
    beam.moveTo(cx + sway - topHalf, sourceY);
    beam.lineTo(cx + sway + topHalf, sourceY);
    beam.lineTo(cx + bottomHalf, floorY);
    beam.lineTo(cx - bottomHalf, floorY);
    beam.closePath();
    beam.clip();
    const across = beam.createLinearGradient(cx - bottomHalf, 0, cx + bottomHalf, 0);
    across.addColorStop(0, "rgba(255, 248, 235, 0)");
    across.addColorStop(0.5, `rgba(255, 248, 235, ${0.09 * beamPower})`);
    across.addColorStop(1, "rgba(255, 248, 235, 0)");
    beam.fillStyle = across;
    beam.fillRect(0, 0, w, h);
    const down = beam.createLinearGradient(0, sourceY, 0, floorY);
    down.addColorStop(0, withAlpha(tint, 0.16 * beamPower));
    down.addColorStop(0.55, withAlpha(tint, 0.06 * beamPower));
    down.addColorStop(1, withAlpha(tint, 0.02));
    beam.fillStyle = down;
    beam.fillRect(0, 0, w, h);
    // Faint shafts inside the beam, shifting very slowly.
    for (let k = 0; k < 5; k++) {
      const offset = Math.sin(time * (0.05 + k * 0.013) + k * 2.4) * 0.7;
      const x0 = cx + sway + offset * topHalf, x1 = cx + offset * bottomHalf;
      const shaft = beam.createLinearGradient(0, sourceY, 0, floorY);
      shaft.addColorStop(0, `rgba(255, 250, 240, ${0.05 * beamPower})`);
      shaft.addColorStop(1, "rgba(255, 250, 240, 0)");
      beam.strokeStyle = shaft;
      beam.lineWidth = 18 + k * 9;
      beam.beginPath();
      beam.moveTo(x0, sourceY);
      beam.lineTo(x1, floorY);
      beam.stroke();
    }
    beam.restore();
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(spotlightLayer, 0, 0, w, h);
    // Dust, only visible inside the beam.
    for (const m of motes) {
      const y = ((m.y + time * m.speed * (m.phase % 2 > 1 ? 1 : -0.6)) % 1 + 1) % 1;
      const py = sourceY + y * (floorY - sourceY);
      const half = topHalf + (bottomHalf - topHalf) * y;
      const px = cx + sway * (1 - y) + (m.x * 2 - 1) * half + Math.sin(time * 0.3 + m.phase) * 6;
      const inBeam = 1 - Math.abs(px - cx) / half;
      const glint = Math.max(0, Math.sin(time * (0.8 + m.speed * 40) + m.phase));
      const a = inBeam * (0.12 + glint * glint * (0.25 + energy.highs * 0.45)) * (1 - y * 0.5);
      if (a < 0.02) continue;
      ctx.fillStyle = `rgba(255, 250, 238, ${a})`;
      ctx.beginPath();
      ctx.arc(px, py, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Where the light lands: a warm pool around the record.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const pool = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * (0.42 + energy.bass * 0.05));
    pool.addColorStop(0, withAlpha(tint, 0.14 * beamPower));
    pool.addColorStop(1, withAlpha(tint, 0));
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    paintVignette(ctx, canvas, 0.78);
  },
};

export const BACKGROUNDS: Record<string, Background> = {
  chromaticAtmosphere,
  albumDreamscape,
  liquidLight,
  deepSpace,
  nebula,
  spotlight,
};

export const DEFAULT_BACKGROUND = "deepSpace";

export function getBackground(id: string): Background {
  return BACKGROUNDS[id] || BACKGROUNDS[DEFAULT_BACKGROUND];
}

export * from "./types";
