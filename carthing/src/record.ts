// The cover as a spinning record, ported from the desktop app. The record (with
// the cover as its label) is drawn once per song; the lamp's reflection, the
// bevel and the spindle are drawn once and never turn. Each frame is two images.
import { css, type RGB } from "./palette";

export const RECORD_PX = 180; // radius the images are drawn at
export const LABEL = 0.62; // label radius as a share of the record's
const GROOVES_FROM = 0.65;
const GROOVES_TO = 0.975;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function random(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** The record and its label: grooves, gaps between tracks, dust, the cover. */
export function drawRecord(art: HTMLImageElement | null, tint: RGB, key: string): HTMLCanvasElement {
  const px = RECORD_PX;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px * 2;
  const ctx = canvas.getContext("2d")!;
  const c = px;
  const rand = random(hash(key));

  const body = ctx.createRadialGradient(c, c, px * LABEL, c, c, px);
  body.addColorStop(0, "#121113");
  body.addColorStop(1, "#0a0a0b");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(c, c, px, 0, Math.PI * 2);
  ctx.fill();

  const gaps: number[] = [];
  const tracks = 4 + Math.floor(rand() * 5);
  let at = GROOVES_TO;
  for (let t = 0; t < tracks - 1; t++) {
    at -= ((GROOVES_TO - GROOVES_FROM) / tracks) * (0.6 + rand() * 0.8);
    if (at > GROOVES_FROM + 0.03) gaps.push(at);
  }
  ctx.lineWidth = 0.6;
  for (let r = px * GROOVES_FROM; r < px * GROOVES_TO; r += 0.9) {
    if (gaps.some((g) => Math.abs(r / px - g) < 0.008)) continue;
    const shade = Math.round(30 + rand() * 24);
    ctx.strokeStyle = `rgba(${shade},${shade},${shade + 2},${(0.25 + rand() * 0.22).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const g of gaps) {
    ctx.strokeStyle = "rgba(62,62,66,0.4)";
    ctx.lineWidth = px * 0.01;
    ctx.beginPath();
    ctx.arc(c, c, px * g, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const [from, to] of [
    [LABEL, GROOVES_FROM - 0.008],
    [GROOVES_TO + 0.004, 1],
  ]) {
    const band = ctx.createRadialGradient(c, c, px * from, c, c, px * to);
    band.addColorStop(0, "rgba(38,38,42,0.5)");
    band.addColorStop(0.5, "rgba(24,24,27,0.4)");
    band.addColorStop(1, "rgba(38,38,42,0.5)");
    ctx.fillStyle = band;
    ctx.beginPath();
    ctx.arc(c, c, px * to, 0, Math.PI * 2);
    ctx.arc(c, c, px * from, 0, Math.PI * 2, true);
    ctx.fill();
  }
  // Faint uneven sheen and dust: you don't see them, but you see the record turn.
  for (let i = 0; i < 7; i++) {
    const r = px * (GROOVES_FROM + rand() * (GROOVES_TO - GROOVES_FROM));
    const start = rand() * Math.PI * 2;
    ctx.strokeStyle = `rgba(84,84,90,${(0.06 + rand() * 0.07).toFixed(3)})`;
    ctx.lineWidth = px * (0.01 + rand() * 0.03);
    ctx.beginPath();
    ctx.arc(c, c, r, start, start + 0.6 + rand() * 1.6);
    ctx.stroke();
  }
  for (let i = 0; i < 40; i++) {
    const r = px * (GROOVES_FROM + rand() * (GROOVES_TO - GROOVES_FROM));
    const a = rand() * Math.PI * 2;
    ctx.fillStyle = `rgba(205,205,210,${(0.1 + rand() * 0.2).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, 0.5 + rand() * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // The label: the cover, with a slightly darker paper rim.
  const label = px * LABEL;
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, label, 0, Math.PI * 2);
  ctx.clip();
  if (art) {
    const scale = Math.max((label * 2) / art.naturalWidth, (label * 2) / art.naturalHeight);
    const w = art.naturalWidth * scale;
    const h = art.naturalHeight * scale;
    ctx.drawImage(art, c - w / 2, c - h / 2, w, h);
  } else {
    const plain = ctx.createRadialGradient(c - label * 0.3, c - label * 0.3, 0, c, c, label);
    plain.addColorStop(0, css(tint));
    plain.addColorStop(1, "#1a1720");
    ctx.fillStyle = plain;
    ctx.fillRect(c - label, c - label, label * 2, label * 2);
  }
  const rim = ctx.createRadialGradient(c, c, label * 0.72, c, c, label);
  rim.addColorStop(0, "rgba(0,0,0,0)");
  rim.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.fillStyle = rim;
  ctx.fillRect(c - label, c - label, label * 2, label * 2);
  ctx.restore();
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c, c, label, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

/**
 * Everything that doesn't turn: the lamp's reflection (two soft wedges broken
 * into fine lines by the grooves), the bevel, a gloss on the label and the
 * spindle. Chrome 69 has no conic gradients, so the wedges are thin slices.
 */
export function drawSheen(): HTMLCanvasElement {
  const px = RECORD_PX;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px * 2;
  const ctx = canvas.getContext("2d")!;
  const c = px;

  const light = document.createElement("canvas");
  light.width = light.height = px * 2;
  const l = light.getContext("2d")!;
  const wedge = (centre: number, peak: number) => {
    const slices = 28;
    const half = 0.5;
    for (let i = 0; i < slices; i++) {
      const a0 = centre - half + (i / slices) * half * 2;
      const a1 = a0 + (half * 2) / slices + 0.004;
      const d = Math.abs((a0 + a1) / 2 - centre) / half;
      const alpha = peak * Math.pow(Math.cos((d * Math.PI) / 2), 3);
      if (alpha < 0.004) continue;
      l.fillStyle = `rgba(240,242,250,${alpha.toFixed(3)})`;
      l.beginPath();
      l.moveTo(c, c);
      l.arc(c, c, px, a0, a1);
      l.closePath();
      l.fill();
    }
  };
  wedge(-2.35, 0.5);
  wedge(0.79, 0.3);
  // Keep the light only on the grooves, as fine rings.
  l.globalCompositeOperation = "destination-in";
  l.lineWidth = 0.6;
  const rand = random(0x5bd1e995);
  for (let r = px * GROOVES_FROM; r < px * GROOVES_TO; r += 0.9) {
    l.strokeStyle = `rgba(255,255,255,${(0.35 + rand() * 0.65).toFixed(3)})`;
    l.beginPath();
    l.arc(c, c, r, 0, Math.PI * 2);
    l.stroke();
  }
  ctx.drawImage(light, 0, 0);

  // Bevel.
  const bevel = ctx.createLinearGradient(0, 0, px * 2, px * 2);
  bevel.addColorStop(0, "rgba(255,255,255,0.22)");
  bevel.addColorStop(0.5, "rgba(255,255,255,0.04)");
  bevel.addColorStop(1, "rgba(255,255,255,0.12)");
  ctx.strokeStyle = bevel;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(c, c, px - 0.6, 0, Math.PI * 2);
  ctx.stroke();

  // Gloss on the label.
  const label = px * LABEL;
  const gloss = ctx.createLinearGradient(c - label, c - label, c + label * 0.4, c + label * 0.4);
  gloss.addColorStop(0, "rgba(255,255,255,0.1)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.arc(c, c, label, 0, Math.PI * 2);
  ctx.fill();

  // Spindle.
  const pin = px * 0.026;
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.beginPath();
  ctx.arc(c, c, pin * 1.45, 0, Math.PI * 2);
  ctx.fill();
  const metal = ctx.createRadialGradient(c - pin * 0.35, c - pin * 0.35, pin * 0.1, c, c, pin);
  metal.addColorStop(0, "#f4f4f6");
  metal.addColorStop(0.45, "#a9abb2");
  metal.addColorStop(1, "#4a4c52");
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.arc(c, c, pin, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}
