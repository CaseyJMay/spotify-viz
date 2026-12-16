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
      ctx.globalAlpha = 0.5 + scene.accentStrength * 0.12 + energy.mids * 0.08;
      ctx.globalCompositeOperation = "screen";
      ctx.filter = `blur(${54 + scene.texture * 8 + energy.highs * 8}px) saturate(1.5) brightness(0.85)`;
      ctx.drawImage(albumImage, -width / 2, -height / 2, width, height);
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

export const BACKGROUNDS: Record<string, Background> = {
  chromaticAtmosphere,
  albumDreamscape,
  liquidLight,
  deepSpace,
};

export const DEFAULT_BACKGROUND = "deepSpace";

export function getBackground(id: string): Background {
  return BACKGROUNDS[id] || BACKGROUNDS[DEFAULT_BACKGROUND];
}

export * from "./types";
