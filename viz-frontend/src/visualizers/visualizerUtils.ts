import { ALBUM_RADIUS, BASS_THUMP_DURATION, BASS_THUMP_SCALE_MIN } from "../constants";
import { Bands } from "../types";
import { VisualizerParams } from "./types";

export function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function bandLevel(bands: Bands, index: number): number {
  return clamp((bands["bucket" + (index + 1)] || 0) / 90);
}

export function bandEnergy(bands: Bands, start: number, end: number): number {
  let total = 0;
  let count = 0;
  for (let index = start; index <= end; index += 1) {
    total += bandLevel(bands, index);
    count += 1;
  }
  return count > 0 ? total / count : 0;
}

export function paletteColor(colors: string[], index: number): string {
  const fallback = ["rgb(32, 215, 232)", "rgb(119, 99, 255)", "rgb(255, 98, 95)"];
  const palette = colors.length > 0 ? colors : fallback;
  return palette[index % palette.length] || fallback[index % fallback.length];
}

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

export function smoothValue(current: number, target: number, speed = 0.12): number {
  return current + (target - current) * speed;
}

export function drawAlbumDisc(params: VisualizerParams): void {
  const { ctx, canvas, albumImage, config, lastRippleTrigger, gradientColors } = params;
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;
  let scale = 1;

  if (config.bassThump) {
    const elapsed = performance.now() - lastRippleTrigger;
    if (elapsed < BASS_THUMP_DURATION) {
      const half = BASS_THUMP_DURATION / 2;
      scale = elapsed < half
        ? 1 - 0.05 * (elapsed / half)
        : BASS_THUMP_SCALE_MIN + 0.1 * ((elapsed - half) / half);
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, ALBUM_RADIUS, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(centerX, centerY);
  ctx.scale(scale, scale);

  if (albumImage) {
    ctx.drawImage(albumImage, -ALBUM_RADIUS, -ALBUM_RADIUS, ALBUM_RADIUS * 2, ALBUM_RADIUS * 2);
  } else {
    const placeholder = ctx.createRadialGradient(0, -30, 10, 0, 0, ALBUM_RADIUS);
    placeholder.addColorStop(0, colorWithAlpha(paletteColor(gradientColors, 0), 0.3));
    placeholder.addColorStop(1, "rgba(7, 10, 14, 0.94)");
    ctx.fillStyle = placeholder;
    ctx.fillRect(-ALBUM_RADIUS, -ALBUM_RADIUS, ALBUM_RADIUS * 2, ALBUM_RADIUS * 2);
  }
  ctx.restore();

  const edge = ctx.createLinearGradient(
    centerX - ALBUM_RADIUS,
    centerY - ALBUM_RADIUS,
    centerX + ALBUM_RADIUS,
    centerY + ALBUM_RADIUS
  );
  edge.addColorStop(0, colorWithAlpha(paletteColor(gradientColors, 0), 0.55));
  edge.addColorStop(0.5, "rgba(255,255,255,.52)");
  edge.addColorStop(1, colorWithAlpha(paletteColor(gradientColors, 2), 0.5));
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(centerX, centerY, ALBUM_RADIUS + 1, 0, Math.PI * 2);
  ctx.stroke();
}
