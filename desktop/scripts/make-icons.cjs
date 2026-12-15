#!/usr/bin/env node
// Regenerates every VizJam icon from the Halo mark: the Mac app icon, the
// menu-bar template images, and the website's favicon and app icons.
// Needs rsvg-convert and ImageMagick (`brew install librsvg imagemagick`).
//   node desktop/scripts/make-icons.cjs
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "../..");
const pub = path.join(root, "viz-frontend/public");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vizjam-icons-"));

// Same geometry as viz-frontend/src/components/HaloMark.tsx (48-unit box).
function halo(ticks, scale = 1, offset = 0) {
  let d = "";
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2 - Math.PI / 2;
    const len = 3 + Math.abs(Math.sin(i * (ticks > 16 ? 0.9 : 1.3))) * 9;
    const p = (r) => [offset + (24 + Math.cos(a) * r) * scale, offset + (24 + Math.sin(a) * r) * scale].map((v) => v.toFixed(2));
    const [x1, y1] = p(11);
    const [x2, y2] = p(11 + len);
    d += `M${x1} ${y1}L${x2} ${y2}`;
  }
  return d;
}

const GRADIENT = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFD9E8"/><stop offset="1" stop-color="#8E9BFF"/></linearGradient>`;
const TILE_FILL = `<radialGradient id="bg" cx="0.5" cy="0.4" r="0.7"><stop offset="0" stop-color="#241B3D"/><stop offset="1" stop-color="#0B0914"/></radialGradient>`;

// A dark tile with the glowing Halo. `size` is the tile; `inset` leaves room
// around it (the macOS icon grid wants an 824px tile in a 1024px canvas).
function tileSvg({ canvas, tile, radius, shadow = false, ticks = 24 }) {
  const o = (canvas - tile) / 2;
  const markScale = (tile * 0.64) / 48;
  const markOffset = o / markScale + (tile - 48 * markScale) / 2 / markScale;
  const sw = ticks > 16 ? 1.7 : 3.4;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  <defs>${GRADIENT}${TILE_FILL}
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${(2.6 * markScale).toFixed(1)}"/></filter>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${(canvas * 0.012).toFixed(1)}"/></filter>
  </defs>
  ${shadow ? `<rect x="${o}" y="${o + canvas * 0.012}" width="${tile}" height="${tile}" rx="${radius}" fill="#000" opacity="0.5" filter="url(#shadow)"/>` : ""}
  <rect x="${o}" y="${o}" width="${tile}" height="${tile}" rx="${radius}" fill="url(#bg)"/>
  <rect x="${o + 0.5}" y="${o + 0.5}" width="${tile - 1}" height="${tile - 1}" rx="${radius}" fill="none" stroke="#FFFFFF" stroke-opacity="0.1"/>
  <g transform="scale(${markScale.toFixed(4)})">
    <path d="${halo(ticks, 1, markOffset)}" stroke="url(#g)" stroke-width="${sw * 1.7}" stroke-linecap="round" fill="none" opacity="0.6" filter="url(#glow)"/>
    <path d="${halo(ticks, 1, markOffset)}" stroke="url(#g)" stroke-width="${sw}" stroke-linecap="round" fill="none"/>
  </g>
</svg>`;
}

function render(svg, out, size) {
  const src = path.join(tmp, path.basename(out) + ".svg");
  fs.writeFileSync(src, svg);
  execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), "-o", out, src]);
}

// Mac app icon (electron-builder makes the .icns from this).
render(tileSvg({ canvas: 1024, tile: 824, radius: 185, shadow: true }), path.join(root, "desktop/build/icon.png"), 1024);

// Menu-bar template: black on transparent; macOS tints it for light/dark.
const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><path d="${halo(12)}" stroke="#000" stroke-width="4.4" stroke-linecap="round" fill="none"/></svg>`;
render(traySvg, path.join(root, "desktop/assets/trayTemplate.png"), 16);
render(traySvg, path.join(root, "desktop/assets/trayTemplate@2x.png"), 32);

// Website: scalable favicon, PNG app icons and a multi-size .ico.
fs.writeFileSync(path.join(pub, "vizjam-halo.svg"), tileSvg({ canvas: 64, tile: 64, radius: 15, ticks: 12 }) + "\n");
render(tileSvg({ canvas: 512, tile: 512, radius: 115 }), path.join(pub, "vizjam-halo-512.png"), 512);
render(tileSvg({ canvas: 192, tile: 192, radius: 43 }), path.join(pub, "vizjam-halo-192.png"), 192);
const icoParts = [16, 32, 48, 64].map((size) => {
  const out = path.join(tmp, `ico-${size}.png`);
  render(tileSvg({ canvas: size, tile: size, radius: size * 0.23, ticks: size < 48 ? 12 : 24 }), out, size);
  return out;
});
execFileSync("magick", [...icoParts, path.join(pub, "vizjam-halo.ico")]);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("Icons written.");
