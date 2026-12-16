import { ALBUM_RADIUS } from "../constants";
import { recordLayer } from "../canvas/vinyl";
import { Visualizer } from "./types";
import { colorWithAlpha, createFollower, discRadius, drawAlbumDisc, vividColor } from "./visualizerUtils";

// Tide: the record hangs like a moon over still, dark water. Its reflection
// breaks into shimmering slices that sway with the bass, a path of moonlight
// glints with the treble, and each bass hit sends a slow ripple out across the
// surface. Calm by design: nothing moves fast, it just breathes. With Vinyl on,
// the reflection is the record itself as it's drawn: it turns with it.

let reflection: HTMLCanvasElement | null = null;
let reflectionKey = "";
const sway = createFollower(120, 900);
const sparkle = createFollower(60, 500);
type Ripple = { at: number; strength: number };
let ripples: Ripple[] = [];

/** The moon's face as it will be mirrored: the artwork (or a soft disc), as a dark record when Vinyl is on. */
function buildReflection(size: number, image: HTMLImageElement | null, vinyl: boolean, tint: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const r = size / 2;
  g.save();
  g.beginPath();
  g.arc(r, r, r, 0, Math.PI * 2);
  g.clip();
  if (vinyl) {
    g.fillStyle = "#0d0c10";
    g.fillRect(0, 0, size, size);
    for (let k = 0; k < 18; k++) {
      g.strokeStyle = `rgba(255, 255, 255, ${0.025 + (k % 3) * 0.01})`;
      g.beginPath();
      g.arc(r, r, r * (0.64 + k * 0.019), 0, Math.PI * 2);
      g.stroke();
    }
  }
  const labelR = vinyl ? r * 0.6 : r;
  if (image) {
    g.save();
    g.beginPath();
    g.arc(r, r, labelR, 0, Math.PI * 2);
    g.clip();
    g.drawImage(image, r - labelR, r - labelR, labelR * 2, labelR * 2);
    g.restore();
  } else {
    const core = g.createRadialGradient(r, r, 0, r, r, labelR);
    core.addColorStop(0, colorWithAlpha(tint, 0.8));
    core.addColorStop(1, colorWithAlpha(tint, 0.1));
    g.fillStyle = core;
    g.fillRect(0, 0, size, size);
  }
  g.restore();
  return c;
}

export const tideVisualizer: Visualizer = {
  name: "Tide",
  description: "The record as a moon over dark water, its reflection swaying with the music",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors, albumImage, config } = params;
    const now = performance.now();
    const time = now / 1000;
    const width = canvas.width;
    const height = canvas.height;
    const cx = width / 2;
    const cy = height / 2;
    // The horizon stays put; the moon (and so its reflection) swells with the bass.
    const restR = ALBUM_RADIUS * 1.04;
    const moonR = restR * (discRadius(params) / ALBUM_RADIUS);
    const horizon = Math.min(height - 40, cy + restR * 1.1);
    const light = vividColor(gradientColors, 0);
    const swell = sway(Math.max(music.breath * 0.8, music.low * 0.6), now);
    const glint = sparkle(music.highs, now);

    // Moonlight in the sky around the record.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const sky = ctx.createRadialGradient(cx, cy, moonR * 0.95, cx, cy, moonR * (2 + swell * 0.45));
    sky.addColorStop(0, colorWithAlpha(light, 0.09 + swell * 0.12));
    sky.addColorStop(1, colorWithAlpha(light, 0));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, horizon);
    ctx.restore();

    // The water darkens gradually below the horizon (no hard edge), and a low
    // mist of moonlight lies along the horizon itself.
    const fadeFrom = horizon - restR * 0.2;
    const water = ctx.createLinearGradient(0, fadeFrom, 0, height);
    water.addColorStop(0, "rgba(3, 3, 8, 0)");
    water.addColorStop(Math.min(0.9, (restR * 0.75) / Math.max(1, height - fadeFrom)), "rgba(3, 3, 8, 0.62)");
    water.addColorStop(1, "rgba(1, 1, 4, 0.88)");
    ctx.fillStyle = water;
    ctx.fillRect(0, fadeFrom, width, height - fadeFrom);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.translate(cx, horizon);
    ctx.scale(1, 0.07);
    const mist = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.55);
    mist.addColorStop(0, colorWithAlpha(light, 0.16 + swell * 0.08));
    mist.addColorStop(0.5, colorWithAlpha(light, 0.05 + swell * 0.03));
    mist.addColorStop(1, colorWithAlpha(light, 0));
    ctx.fillStyle = mist;
    ctx.fillRect(-width, -width * 0.55, width * 2, width * 1.1);
    ctx.restore();

    // The reflection: the moon mirrored below the horizon, cut into thin slices
    // that sway sideways, stretched by perspective and fading with depth.
    const size = moonR * 2;
    // The source: the record as drawn this moment, or a still copy of the art.
    let source: CanvasImageSource;
    let sx = 0;
    let sy = 0;
    let sSize: number;
    const layer = config.vinyl ? recordLayer() : null;
    if (layer) {
      source = layer.canvas;
      sSize = layer.radiusPx * 2;
      sx = sy = layer.canvas.width / 2 - layer.radiusPx;
    } else {
      const built = Math.round(restR * 2);
      const key = `${built}|${albumImage?.src ?? ""}|${config.vinyl}|${light}`;
      if (!reflection || key !== reflectionKey) {
        reflection = buildReflection(built, albumImage, !!config.vinyl, light);
        reflectionKey = key;
      }
      source = reflection;
      sSize = built;
    }
    const k = sSize / size; // source pixels per on-screen pixel of the moon
    const mirrorTop = horizon; // the moon's lowest point maps to the horizon
    const gap = horizon - (cy + moonR);
    const squash = 0.72; // seen at a low angle, the reflection is foreshortened
    const reflectedHeight = size * squash;
    const sliceH = 3;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let y = 0; y < reflectedHeight && mirrorTop + y < height; y += sliceH) {
      const depth = y / reflectedHeight;
      const sourceY = size - (y + gap * 0.3) / squash; // mirrored row of the moon
      if (sourceY < 0 || sourceY > size) continue;
      // Rises out of the mist instead of starting at a line.
      const emerge = Math.min(1, y / (reflectedHeight * 0.14));
      const wave =
        Math.sin(time * 1.1 + y * 0.09) * (1.5 + depth * 10) * (0.35 + swell) +
        Math.sin(time * 0.53 - y * 0.031) * (1 + depth * 6) * (0.4 + swell * 0.6);
      const stretch = 1 + depth * 0.35 + swell * 0.12;
      ctx.globalAlpha =
        emerge * emerge * (3 - 2 * emerge) * (0.62 - depth * 0.42) * (0.8 + swell * 0.35) * (0.78 + 0.22 * Math.sin(y * 0.7 + time * 3));
      const dw = size * stretch;
      ctx.drawImage(source, sx, sy + sourceY * k, sSize, (sliceH / squash) * k, cx - dw / 2 + wave, mirrorTop + y, dw, sliceH);
    }
    ctx.restore();

    // The surface: faint, wavering lines of sky light, closer together near the horizon.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let k = 0; k < 34; k++) {
      const t = k / 34;
      const y = horizon + 3 + Math.pow(t, 1.7) * (height - horizon - 6);
      const a = (0.05 - t * 0.03) * (0.7 + 0.3 * Math.sin(time * 0.8 + k * 1.9)) * (0.8 + swell * 0.4);
      const shift = Math.sin(time * 0.4 + k) * width * 0.08;
      const band = ctx.createLinearGradient(0, 0, width, 0);
      band.addColorStop(0, colorWithAlpha(light, 0));
      band.addColorStop(0.5 + shift / width, colorWithAlpha(light, a));
      band.addColorStop(1, colorWithAlpha(light, 0));
      ctx.fillStyle = band;
      ctx.fillRect(0, y, width, 1);
    }
    ctx.restore();

    // A path of moonlight on the water: soft glints that come and go with the treble.
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < 70; i++) {
      const seed = Math.sin(i * 12.9898) * 43758.5453;
      const s = seed - Math.floor(seed);
      const depth = Math.pow(((i * 0.6180339) % 1), 1.6);
      const y = horizon + 4 + depth * (height - horizon - 8);
      const spread = moonR * (0.35 + depth * 1.6);
      const x = cx + Math.sin(i * 7.31 + time * (0.12 + s * 0.2)) * spread;
      const twinkle = Math.max(0, Math.sin(time * (1.3 + s * 2.2) + s * 30));
      const a = twinkle * twinkle * (0.12 + glint * 0.4) * (1 - depth * 0.5);
      if (a < 0.01) continue;
      const len = 6 + depth * 26;
      const grad = ctx.createLinearGradient(x - len, y, x + len, y);
      grad.addColorStop(0, colorWithAlpha(light, 0));
      grad.addColorStop(0.5, colorWithAlpha("rgb(255, 250, 240)", a));
      grad.addColorStop(1, colorWithAlpha(light, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(x - len, y - 0.6, len * 2, 1.2 + depth);
    }
    ctx.restore();

    // Ripples: each bass hit sends a slow, flattened ring out across the water.
    if (music.ring.fired) {
      ripples.push({ at: now, strength: music.ring.downbeat ? 1 : 0.6 });
      if (ripples.length > 6) ripples = ripples.slice(-6);
    }
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ripples = ripples.filter((rp) => now - rp.at < 4200);
    for (const rp of ripples) {
      const age = (now - rp.at) / 4200;
      const ease = 1 - Math.pow(1 - age, 2.2);
      const rx = moonR * (0.45 + ease * 3);
      const ry = rx * 0.12;
      const ryCentre = horizon + moonR * 0.4 + ease * moonR * 0.2;
      ctx.strokeStyle = colorWithAlpha(light, (1 - age) * (1 - age) * 0.26 * rp.strength);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(cx, ryCentre, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    drawAlbumDisc(params);
  },
};
