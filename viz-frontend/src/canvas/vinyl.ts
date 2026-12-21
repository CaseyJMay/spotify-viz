import { ALBUM_RADIUS } from "../constants";
import { sceneScale } from "./sceneScale";
import type { MusicState } from "../audio/engine";
import { Song } from "../types";

// The centre piece as a spinning record: the album art is the label, the
// grooves turn with it, and the light reflects off the grooves in two fixed
// wedges, the way a real record on a turntable catches a lamp. Only the
// record turns; the light stays put, which is what sells the illusion.
//
// It's drawn on its own canvas at the screen's full pixel density (the main
// canvas is 1x), so the grooves stay sharp on a Retina display.

// Slower than a real 33⅓ so the artwork on the label stays readable.
const RPM = 20;
// The label is oversized (a real one is about 0.33) so the art reads clearly.
const LABEL = 0.6; // label radius as a share of the record's
const GROOVES_FROM = 0.635;
const GROOVES_TO = 0.975;
const MARGIN = 1.14; // room round the record for its shadow

let texture: HTMLCanvasElement | null = null;
let grooveMask: HTMLCanvasElement | null = null;
let sheenLayer: HTMLCanvasElement | null = null;
let textureKey = "";
let angle = 0;
let speed = 0; // revolutions per second, eased
let lastAt = 0;

interface RecordParams {
  music: MusicState;
  song: Song;
  albumImage: HTMLImageElement | null;
  accent: string;
  bassThump: boolean;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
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

/**
 * The record's surface, drawn once per song and size: grooves of slightly
 * varying depth, the gaps between tracks, the smooth lead-in and run-out,
 * and a few specks of dust so the spin can be seen.
 */
/**
 * How much light each groove gives back: fine rings of varying strength, and
 * almost none in the gaps between tracks. Concentric, so it never needs to
 * turn. The reflection is cut through this, which breaks it into the fine
 * lines you see on a real record under a lamp.
 */
function buildGrooveMask(px: number, seed: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.ceil(px * 2);
  const ctx = canvas.getContext("2d")!;
  const c = px;
  const rand = random(seed ^ 0x5bd1e995);
  const step = Math.max(0.55, px / 520);
  ctx.lineWidth = step * 0.75;
  for (let r = px * GROOVES_FROM; r < px * GROOVES_TO; r += step) {
    ctx.strokeStyle = `rgba(255,255,255,${0.35 + rand() * 0.65})`;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvas;
}

function buildTexture(px: number, seed: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.ceil(px * 2);
  const ctx = canvas.getContext("2d")!;
  const c = px;
  const rand = random(seed);

  // Vinyl: near-black with the faintest warmth.
  const body = ctx.createRadialGradient(c, c, px * LABEL, c, c, px);
  body.addColorStop(0, "#111012");
  body.addColorStop(1, "#0a0a0b");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(c, c, px, 0, Math.PI * 2);
  ctx.fill();

  // Gaps between tracks: four to eight, spaced like real side lengths.
  const gaps: number[] = [];
  const tracks = 4 + Math.floor(rand() * 5);
  let at = GROOVES_TO;
  for (let t = 0; t < tracks - 1; t += 1) {
    at -= ((GROOVES_TO - GROOVES_FROM) / tracks) * (0.6 + rand() * 0.8);
    if (at > GROOVES_FROM + 0.03) gaps.push(at);
  }

  // Grooves: one fine ring per device pixel or so, each a touch lighter or
  // darker than its neighbours.
  const step = Math.max(0.55, px / 520);
  ctx.lineWidth = step * 0.7;
  for (let r = px * GROOVES_FROM; r < px * GROOVES_TO; r += step) {
    const share = r / px;
    if (gaps.some((g) => Math.abs(share - g) < 0.007)) continue;
    const shade = 30 + rand() * 22;
    ctx.strokeStyle = `rgba(${shade}, ${shade}, ${shade + 2}, ${0.22 + rand() * 0.2})`;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Track gaps read as smooth, slightly glossier bands.
  for (const g of gaps) {
    ctx.strokeStyle = "rgba(60, 60, 64, 0.35)";
    ctx.lineWidth = px * 0.009;
    ctx.beginPath();
    ctx.arc(c, c, px * g, 0, Math.PI * 2);
    ctx.stroke();
  }
  // The smooth run-out round the label, and the lead-in at the edge.
  for (const [from, to] of [[LABEL, GROOVES_FROM - 0.008], [GROOVES_TO + 0.004, 1]]) {
    const band = ctx.createRadialGradient(c, c, px * from, c, c, px * to);
    band.addColorStop(0, "rgba(38, 38, 42, 0.5)");
    band.addColorStop(0.5, "rgba(24, 24, 27, 0.4)");
    band.addColorStop(1, "rgba(38, 38, 42, 0.5)");
    ctx.fillStyle = band;
    ctx.beginPath();
    ctx.arc(c, c, px * to, 0, Math.PI * 2);
    ctx.arc(c, c, px * from, 0, Math.PI * 2, true);
    ctx.fill();
  }

  // The tiny unevenness of a pressing: faint, very wide arcs of slightly
  // different sheen. You don't see them, but you see the record turning.
  for (let i = 0; i < 7; i += 1) {
    const r = px * (GROOVES_FROM + rand() * (GROOVES_TO - GROOVES_FROM));
    const start = rand() * Math.PI * 2;
    ctx.strokeStyle = `rgba(80, 80, 86, ${0.05 + rand() * 0.06})`;
    ctx.lineWidth = px * (0.01 + rand() * 0.03);
    ctx.beginPath();
    ctx.arc(c, c, r, start, start + 0.6 + rand() * 1.6);
    ctx.stroke();
  }
  // Dust and a hairline scratch or two.
  for (let i = 0; i < 46; i += 1) {
    const r = px * (GROOVES_FROM + rand() * (GROOVES_TO - GROOVES_FROM));
    const a = rand() * Math.PI * 2;
    ctx.fillStyle = `rgba(200, 200, 205, ${0.08 + rand() * 0.18})`;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, Math.max(0.4, px * 0.002 * rand()), 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 2; i += 1) {
    const r = px * (0.5 + rand() * 0.4);
    const a = rand() * Math.PI * 2;
    ctx.strokeStyle = "rgba(170, 170, 176, 0.07)";
    ctx.lineWidth = Math.max(0.5, px * 0.0015);
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
    ctx.lineTo(c + Math.cos(a + 0.25) * (r + px * 0.06), c + Math.sin(a + 0.25) * (r + px * 0.06));
    ctx.stroke();
  }
  return canvas;
}

// The last record drawn, so other visuals (Tide's reflection) can mirror it
// exactly as it looks: turning, lit, swelling with the bass.
let lastLayer: { canvas: HTMLCanvasElement; radiusPx: number; at: number } | null = null;

/** The record's layer as last drawn (within the last moment), or null when it's hidden. */
export function recordLayer(): { canvas: HTMLCanvasElement; radiusPx: number } | null {
  if (!lastLayer || performance.now() - lastLayer.at > 250 || lastLayer.canvas.style.display === "none") return null;
  return lastLayer;
}

export function hideRecord(canvas: HTMLCanvasElement | null): void {
  if (canvas && canvas.style.display !== "none") canvas.style.display = "none";
}

export function renderRecord(canvas: HTMLCanvasElement, params: RecordParams): void {
  const { music, song, albumImage, accent } = params;
  const now = performance.now();
  const dt = lastAt ? Math.min(100, now - lastAt) / 1000 : 0;
  lastAt = now;

  // Shrink with the rest of the scene in a small window (and grow on a TV).
  // Growing is drawn at the larger size, so the record stays sharp.
  const shrink = sceneScale();
  const dpr = Math.min(3, window.devicePixelRatio || 1) * Math.max(1, shrink);
  const breath = params.bassThump ? music.pulse.value : 0;
  const radius = ALBUM_RADIUS * (1 + 0.04 * breath);
  const cssSize = Math.ceil(ALBUM_RADIUS * 1.04 * MARGIN * 2);
  const px = Math.ceil(cssSize * dpr);
  if (canvas.style.display !== "block") canvas.style.display = "block";
  const transform = shrink !== 1 ? `scale(${shrink.toFixed(4)})` : "";
  if (canvas.style.transform !== transform) canvas.style.transform = transform;
  if (canvas.width !== px) {
    canvas.width = canvas.height = px;
    canvas.style.width = canvas.style.height = cssSize + "px";
    canvas.style.left = `calc(50% - ${cssSize / 2}px)`;
    canvas.style.top = `calc(50% - ${cssSize / 2}px)`;
  }

  // Spin up in about a second when the music plays, wind down when it stops.
  const known = Boolean(song.title);
  const playing = known ? song.is_playing && !music.silent : !music.silent;
  const target = playing ? RPM / 60 : 0;
  speed += (target - speed) * (1 - Math.exp(-dt / (playing ? 0.35 : 0.55)));
  angle = (angle + speed * dt * Math.PI * 2) % (Math.PI * 2);

  const recordPx = radius * dpr;
  lastLayer = { canvas, radiusPx: recordPx, at: now };
  const key = `${Math.round(ALBUM_RADIUS * 1.04 * dpr)}|${song.title}|${song.album}`;
  if (!texture || key !== textureKey) {
    texture = buildTexture(ALBUM_RADIUS * 1.04 * dpr, hash(song.title + song.album));
    grooveMask = buildGrooveMask(ALBUM_RADIUS * 1.04 * dpr, hash(song.title + song.album));
    textureKey = key;
  }

  const ctx = canvas.getContext("2d")!;
  const c = px / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, px, px);

  // Shadow: the record sits slightly above the scene.
  // Kept tight and light so the aura behind the record still shows at its edge.
  const shadow = ctx.createRadialGradient(c, c + recordPx * 0.02, recordPx * 0.96, c, c + recordPx * 0.02, recordPx * 1.07);
  shadow.addColorStop(0, "rgba(0, 0, 0, 0.32)");
  shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(c, c + recordPx * 0.02, recordPx * 1.07, 0, Math.PI * 2);
  ctx.fill();

  // The record itself, turning.
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(angle);
  const scale = recordPx / (texture.width / 2);
  ctx.drawImage(texture, -recordPx, -recordPx, texture.width * scale, texture.height * scale);

  // The label: the album art, turning with the record.
  const label = recordPx * LABEL;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, label, 0, Math.PI * 2);
  ctx.clip();
  if (albumImage) {
    ctx.drawImage(albumImage, -label, -label, label * 2, label * 2);
  } else {
    const plain = ctx.createRadialGradient(-label * 0.3, -label * 0.3, 0, 0, 0, label);
    plain.addColorStop(0, accent);
    plain.addColorStop(1, "#1a1720");
    ctx.fillStyle = plain;
    ctx.fillRect(-label, -label, label * 2, label * 2);
  }
  // Paper labels are slightly darker at the rim.
  const rim = ctx.createRadialGradient(0, 0, label * 0.7, 0, 0, label);
  rim.addColorStop(0, "rgba(0, 0, 0, 0)");
  rim.addColorStop(1, "rgba(0, 0, 0, 0.28)");
  ctx.fillStyle = rim;
  ctx.fillRect(-label, -label, label * 2, label * 2);
  ctx.restore();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.lineWidth = Math.max(1, dpr);
  ctx.beginPath();
  ctx.arc(0, 0, label, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // The light: two fixed wedges of sheen on opposite sides, where the lamp
  // catches the grooves, broken into fine lines by the grooves themselves,
  // plus a soft, broad lift. None of this turns: only the record does.
  const light = -0.85 + Math.sin(now / 9000) * 0.03;
  if (!sheenLayer) sheenLayer = document.createElement("canvas");
  if (sheenLayer.width !== px) sheenLayer.width = sheenLayer.height = px;
  const sl = sheenLayer.getContext("2d")!;
  sl.globalCompositeOperation = "source-over";
  sl.clearRect(0, 0, px, px);
  if (typeof sl.createConicGradient !== "function") {
    drawSheenSlices(sl, c, px, light, accent);
  } else {
  const sheen = sl.createConicGradient(light, c, c);
  const wedge = (at: number, peak: number) => {
    sheen.addColorStop(Math.max(0, at - 0.085), "rgba(255,255,255,0)");
    sheen.addColorStop(Math.max(0, at - 0.03), `rgba(222,226,236,${peak * 0.4})`);
    sheen.addColorStop(at, `rgba(246,247,252,${peak})`);
    sheen.addColorStop(Math.min(1, at + 0.03), `rgba(222,226,236,${peak * 0.4})`);
    sheen.addColorStop(Math.min(1, at + 0.085), "rgba(255,255,255,0)");
  };
  sheen.addColorStop(0, "rgba(255,255,255,0)");
  wedge(0.09, 0.75);
  wedge(0.59, 0.45);
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  sl.fillStyle = sheen;
  sl.fillRect(0, 0, px, px);
  // A wide, faint lift on the lit side, tinted by the album's colour.
  const broad = sl.createConicGradient(light - 0.5, c, c);
  broad.addColorStop(0, "rgba(255,255,255,0)");
  broad.addColorStop(0.1, accentAlpha(accent, 0.12));
  broad.addColorStop(0.22, "rgba(255,255,255,0)");
  broad.addColorStop(1, "rgba(255,255,255,0)");
  sl.fillStyle = broad;
  sl.fillRect(0, 0, px, px);
  }
  // Keep the light only where there are grooves to catch it.
  sl.globalCompositeOperation = "destination-in";
  const maskScale = recordPx / (grooveMask!.width / 2);
  sl.drawImage(grooveMask!, c - recordPx, c - recordPx, grooveMask!.width * maskScale, grooveMask!.height * maskScale);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.drawImage(sheenLayer, 0, 0);
  ctx.restore();

  // Edge: a fine bevel catching the light.
  ctx.save();
  const bevel = ctx.createLinearGradient(c - recordPx, c - recordPx, c + recordPx, c + recordPx);
  bevel.addColorStop(0, "rgba(255,255,255,0.22)");
  bevel.addColorStop(0.5, "rgba(255,255,255,0.04)");
  bevel.addColorStop(1, "rgba(255,255,255,0.12)");
  ctx.strokeStyle = bevel;
  ctx.lineWidth = Math.max(1, dpr * 1.1);
  ctx.beginPath();
  ctx.arc(c, c, recordPx - ctx.lineWidth / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // A faint gloss over the label, fixed like the light.
  const gloss = ctx.createLinearGradient(c - label, c - label, c + label * 0.4, c + label * 0.4);
  gloss.addColorStop(0, "rgba(255,255,255,0.10)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.arc(c, c, label, 0, Math.PI * 2);
  ctx.fill();

  // The spindle: brushed metal, lit from the same side.
  const pin = recordPx * 0.024;
  const metal = ctx.createRadialGradient(c - pin * 0.35, c - pin * 0.35, pin * 0.1, c, c, pin);
  metal.addColorStop(0, "#f4f4f6");
  metal.addColorStop(0.45, "#a9abb2");
  metal.addColorStop(1, "#4a4c52");
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.beginPath();
  ctx.arc(c, c, pin * 1.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.arc(c, c, pin, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * The lamp's light for browsers without conic gradients (older TVs): the same
 * two wedges and broad lift, drawn as fans of thin slices.
 */
function drawSheenSlices(sl: CanvasRenderingContext2D, c: number, px: number, light: number, accent: string): void {
  const TURN = Math.PI * 2;
  const fan = (at: number, halfWidth: number, colour: (strength: number) => string) => {
    const slices = 14;
    for (let i = 0; i < slices; i++) {
      const from = at - halfWidth + (i / slices) * halfWidth * 2;
      const to = from + (halfWidth * 2) / slices;
      const strength = Math.pow(Math.max(0, 1 - Math.abs((from + to) / 2 - at) / halfWidth), 1.6);
      if (strength <= 0.01) continue;
      sl.fillStyle = colour(strength);
      sl.beginPath();
      sl.moveTo(c, c);
      sl.arc(c, c, px, light + from * TURN, light + to * TURN);
      sl.closePath();
      sl.fill();
    }
  };
  fan(0.09, 0.085, (k) => `rgba(240,242,250,${0.75 * k})`);
  fan(0.59, 0.085, (k) => `rgba(240,242,250,${0.45 * k})`);
  fan(0.1 - 0.5, 0.12, (k) => accentAlpha(accent, 0.12 * k));
}

function accentAlpha(color: string, alpha: number): string {
  const m = color.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})` : `rgba(255,255,255,${alpha})`;
}
