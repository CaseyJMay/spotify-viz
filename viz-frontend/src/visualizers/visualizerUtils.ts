import { ALBUM_RADIUS } from "../constants";
import { luminous } from "../components/labels";
import { Bands } from "../types";
import { VisualizerParams } from "./types";

export function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function bandLevel(bands: Bands, index: number): number {
  return clamp((bands["bucket" + (index + 1)] || 0) / 90);
}

export function paletteColor(colors: string[], index: number): string {
  const fallback = ["rgb(32, 215, 232)", "rgb(119, 99, 255)", "rgb(255, 98, 95)"];
  const palette = colors.length > 0 ? colors : fallback;
  return palette[index % palette.length] || fallback[index % fallback.length];
}

/** An album colour lifted so it reads as light on the dark ground. */
export function glowColor(colors: string[], index: number): string {
  return luminous(paletteColor(colors, index), "rgb(244, 241, 236)");
}

/**
 * An album colour kept rich rather than pale: saturated, and lifted only as far
 * as it needs to read on the dark ground. Several of these can overlap with
 * "screen" without washing out to white, which the pale glowColor would.
 */
export function vividColor(colors: string[], index: number): string {
  const rgb = paletteColor(colors, index).match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  const hex = paletteColor(colors, index).match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  let c: number[];
  if (rgb) c = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  else if (hex) c = [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)];
  else return paletteColor(colors, index);
  const avg = (c[0] + c[1] + c[2]) / 3;
  c = c.map((v) => Math.max(0, Math.min(255, avg + (v - avg) * 1.6)));
  // Bring the brightest channel up to about 210, never higher: bright enough
  // to glow, with headroom left so overlaps stay coloured.
  const top = Math.max(1, ...c);
  const gain = Math.max(1, 210 / top);
  c = c.map((v) => Math.min(225, v * gain + 14));
  return "rgb(" + c.map(Math.round).join(", ") + ")";
}

/**
 * A value that follows a target with separate rise and fall times, so a
 * visual can react quickly without snapping. Keep one per thing that moves.
 */
export function createFollower(riseMs: number, fallMs: number): (target: number, now: number) => number {
  let value = 0;
  let last = -1;
  return (target, now) => {
    const dt = last < 0 ? 16 : Math.min(100, Math.max(0, now - last));
    last = now;
    const tau = target > value ? riseMs : fallMs;
    value += (target - value) * (1 - Math.exp(-dt / Math.max(1, tau)));
    return value;
  };
}

const auraBreath = createFollower(70, 300);

export function colorWithAlpha(color: string, alpha: number): string {
  const rgb = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return "rgba(" + rgb[1] + ", " + rgb[2] + ", " + rgb[3] + ", " + clamp(alpha) + ")";

  const hex = color.match(/^#([\da-f]{6})$/i);
  if (hex) {
    const value = Number.parseInt(hex[1], 16);
    return "rgba(" + ((value >> 16) & 255) + ", " + ((value >> 8) & 255) + ", " + (value & 255) + ", " + clamp(alpha) + ")";
  }
  return "rgba(255, 255, 255, " + clamp(alpha) + ")";
}

/** How much the artwork swells on a bass hit (the "Bass pulse" effect). */
export function breath(params: VisualizerParams): number {
  return params.config.bassThump ? params.music.pulse.value : 0;
}

/** The artwork's radius right now, including its breath. */
export function discRadius(params: VisualizerParams): number {
  return ALBUM_RADIUS * (1 + 0.04 * breath(params));
}

/**
 * The centre piece: the album art (or, with none, a glowing core) with a soft
 * light around it that swells with each bass hit.
 */
export function drawAlbumDisc(params: VisualizerParams): void {
  const { ctx, canvas, albumImage, music, gradientColors } = params;
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;
  const swell = breath(params);
  const radius = discRadius(params);
  const accent = glowColor(gradientColors, 0);

  // Light spilling out from behind the artwork: the aura. It breathes with
  // every bass note (music.breath), whether or not Bass pulse is on; Bass
  // pulse adds the artwork's own swell on top.
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  // Eased a little more than the raw bass, and a touch smaller, so it swells
  // with each hit rather than snapping to it.
  const bass = auraBreath(music.breath, music.time);
  const haloRadius = radius * (1.42 + 0.3 * bass + 0.1 * swell);
  const halo = ctx.createRadialGradient(centerX, centerY, radius * 0.92, centerX, centerY, haloRadius);
  halo.addColorStop(0, colorWithAlpha(accent, 0.1 + 0.2 * bass + 0.1 * swell));
  halo.addColorStop(0.45, colorWithAlpha(accent, 0.03 + 0.07 * bass));
  halo.addColorStop(1, colorWithAlpha(accent, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(centerX, centerY, haloRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // With Vinyl on, the record is drawn on its own layer above this one.
  if (params.config.vinyl) return;

  if (albumImage) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(albumImage, centerX - radius, centerY - radius, radius * 2, radius * 2);
    // A faint sheen so the art sits in the light rather than on top of it.
    const sheen = ctx.createLinearGradient(centerX - radius, centerY - radius, centerX + radius, centerY + radius);
    sheen.addColorStop(0, "rgba(255,255,255,0.08)");
    sheen.addColorStop(0.45, "rgba(255,255,255,0)");
    sheen.addColorStop(1, "rgba(0,0,0,0.18)");
    ctx.fillStyle = sheen;
    ctx.fillRect(centerX - radius, centerY - radius, radius * 2, radius * 2);
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = colorWithAlpha("rgb(255,255,255)", 0.22 + 0.25 * swell);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius + 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else {
    drawCore(params, centerX, centerY, radius, swell);
  }
}

/** With no artwork: a soft, breathing core of light ringed by the Halo mark. */
function drawCore(params: VisualizerParams, cx: number, cy: number, radius: number, swell: number): void {
  const { ctx, music, gradientColors } = params;
  const time = performance.now() / 1000;
  const a = glowColor(gradientColors, 0);
  const b = glowColor(gradientColors, 1);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  // Outer haze.
  const haze = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  haze.addColorStop(0, colorWithAlpha(b, 0.16 + 0.1 * music.low));
  haze.addColorStop(0.55, colorWithAlpha(a, 0.05 + 0.06 * swell));
  haze.addColorStop(1, colorWithAlpha(a, 0));
  ctx.fillStyle = haze;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // The nucleus: near-white at the centre, breathing with the bass.
  const nucleus = radius * (0.2 + 0.05 * music.low + 0.06 * swell);
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, nucleus * 2.4);
  core.addColorStop(0, "rgba(255, 252, 246, 0.95)");
  core.addColorStop(0.28, colorWithAlpha(a, 0.75));
  core.addColorStop(1, colorWithAlpha(a, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, nucleus * 2.4, 0, Math.PI * 2);
  ctx.fill();

  // The Halo mark's ticks, slowly turning, lengths following the spectrum.
  const ticks = 48;
  const inner = radius * 0.5;
  ctx.lineCap = "round";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < ticks; i += 1) {
    const progress = i / ticks;
    const angle = progress * Math.PI * 2 + time * 0.05;
    const folded = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
    const level = music.spectrum[Math.round(folded * 24)] ?? 0;
    const length = radius * (0.05 + 0.2 * level + 0.06 * swell) + Math.abs(Math.sin(i * 0.9)) * radius * 0.05;
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * (inner + length), cy + Math.sin(angle) * (inner + length));
  }
  ctx.strokeStyle = colorWithAlpha("rgb(255, 250, 244)", 0.5 + 0.3 * swell);
  ctx.stroke();
  ctx.restore();
}
