/**
 * Compute median from an array of numbers
 */
export function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Calculate brightness of an RGB color string (e.g., "rgb(255, 200, 100)")
 * Returns value 0-255
 */
function getBrightness(colorString: string): number {
  const match = colorString.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!match) return 0;
  const r = parseInt(match[1], 10);
  const g = parseInt(match[2], 10);
  const b = parseInt(match[3], 10);
  // Use luminance formula for perceived brightness
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Darken a color by reducing brightness by a percentage
 */
function darkenColor(colorString: string, darkenPercent: number): string {
  const match = colorString.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!match) return colorString;
  
  const r = parseInt(match[1], 10);
  const g = parseInt(match[2], 10);
  const b = parseInt(match[3], 10);
  
  // Reduce each component by the darken percentage
  const newR = Math.max(0, Math.floor(r * (1 - darkenPercent)));
  const newG = Math.max(0, Math.floor(g * (1 - darkenPercent)));
  const newB = Math.max(0, Math.floor(b * (1 - darkenPercent)));
  
  return `rgb(${newR}, ${newG}, ${newB})`;
}

/**
 * Extract primary colors from image data
 */
export function extractPrimaryColors(imageData: ImageData): string[] {
  const { data } = imageData;
  const colorBuckets: { [key: string]: number } = {};
  
  for (let i = 0; i < data.length; i += 4) {
    const r = Math.min(255, Math.round(data[i] / 32) * 32);
    const g = Math.min(255, Math.round(data[i + 1] / 32) * 32);
    const b = Math.min(255, Math.round(data[i + 2] / 32) * 32);

    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
    // Near-black buckets overwhelmed dark covers and produced three colors
    // that were visually indistinguishable once painted onto the canvas.
    if (brightness < 18) continue;
    if (brightness > 238 && Math.max(r, g, b) - Math.min(r, g, b) < 20) continue;
    
    const key = `${r},${g},${b}`;
    colorBuckets[key] = (colorBuckets[key] || 0) + 1;
  }

  const candidates = Object.entries(colorBuckets)
    .map(([key, count]) => {
      const rgb = key.split(",").map(Number);
      const max = Math.max(...rgb);
      const min = Math.min(...rgb);
      const saturation = max === 0 ? 0 : (max - min) / max;
      const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      const score = count * (0.4 + saturation * 1.6) * (0.45 + Math.sqrt(luminance));
      return { key, rgb, score };
    })
    .sort((a, b) => b.score - a.score);

  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    const distinct = selected.every((existing) =>
      Math.hypot(
        candidate.rgb[0] - existing.rgb[0],
        candidate.rgb[1] - existing.rgb[1],
        candidate.rgb[2] - existing.rgb[2]
      ) >= 52
    );
    if (distinct) selected.push(candidate);
    if (selected.length === 3) break;
  }

  // A monochrome cover may not contain three separated colors. Complete the
  // palette with the strongest remaining visible buckets before falling back.
  for (const candidate of candidates) {
    if (selected.length === 3) break;
    if (!selected.includes(candidate)) selected.push(candidate);
  }

  return selected.length >= 2
    ? selected.map(({ key }) => `rgb(${key})`)
    : ["rgb(20, 30, 48)", "rgb(58, 42, 78)", "rgb(30, 72, 82)"];
}

/**
 * Darken colors that are too bright for readability
 * If brightness > threshold, darken by specified percentage
 */
export function ensureReadableColors(colors: string[], brightnessThreshold: number = 180, darkenPercent: number = 0.4): string[] {
  return colors.map((color) => {
    const brightness = getBrightness(color);
    if (brightness > brightnessThreshold) {
      return darkenColor(color, darkenPercent);
    }
    return color;
  });
}

/**
 * Draw a rounded rectangle on canvas
 */
export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();
}

export function setFittedCanvasFont(ctx: CanvasRenderingContext2D, text: string, weight: number, preferredSize: number, minimumSize: number, maxWidth: number): number {
  let size = preferredSize;
  while (size > minimumSize) {
    ctx.font = weight + " " + size + "px 'Segoe UI', -apple-system, sans-serif";
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = weight + " " + size + "px 'Segoe UI', -apple-system, sans-serif";
  return size;
}

export function drawEllipsedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number): void {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || maxWidth <= 0) return;
  if (ctx.measureText(clean).width <= maxWidth) {
    ctx.fillText(clean, x, y);
    return;
  }
  const graphemes = Array.from(clean);
  const ellipsis = "\u2026";
  let low = 0;
  let high = graphemes.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (ctx.measureText(graphemes.slice(0, middle).join("") + ellipsis).width <= maxWidth) low = middle;
    else high = middle - 1;
  }
  ctx.fillText(graphemes.slice(0, low).join("").trimEnd() + ellipsis, x, y);
}
