import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { colorWithAlpha, discRadius, drawAlbumDisc, glowColor } from "./visualizerUtils";

// Orbit: three tilted orbits around the artwork, one each for bass, mids and
// treble. Bodies glide with the music and leave fading comet tails; bass hits
// swell the inner orbit and the first beat of each bar lights the orbit lines.

const phases = [0.3, 2.1, 4.4];
let lastFrameAt = performance.now();

function orbitalPoint(
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
  rotation: number,
  angle: number
): { x: number; y: number; depth: number } {
  const ellipseX = Math.cos(angle) * radiusX;
  const ellipseY = Math.sin(angle) * radiusY;
  const cosRotation = Math.cos(rotation);
  const sinRotation = Math.sin(rotation);
  return {
    x: centerX + ellipseX * cosRotation - ellipseY * sinRotation,
    y: centerY + ellipseX * sinRotation + ellipseY * cosRotation,
    depth: (Math.sin(angle) + 1) / 2,
  };
}

/** A soft glowing body: a wide faint bloom with a bright centre. */
function drawBody(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, brightness: number): void {
  const bloom = ctx.createRadialGradient(x, y, 0, x, y, size * 4.5);
  bloom.addColorStop(0, colorWithAlpha(color, 0.5 * brightness));
  bloom.addColorStop(0.35, colorWithAlpha(color, 0.16 * brightness));
  bloom.addColorStop(1, colorWithAlpha(color, 0));
  ctx.fillStyle = bloom;
  ctx.beginPath();
  ctx.arc(x, y, size * 4.5, 0, Math.PI * 2);
  ctx.fill();
  const core = ctx.createRadialGradient(x, y, 0, x, y, size);
  core.addColorStop(0, `rgba(255, 252, 246, ${0.95 * brightness})`);
  core.addColorStop(1, colorWithAlpha(color, 0.75 * brightness));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fill();
}

export const orbitalSystemVisualizer: Visualizer = {
  name: "Orbital Choreography",
  description: "Three orbits of light, one each for the bass, mids and treble",
  draw: (params) => {
    const { ctx, canvas, music, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const now = performance.now();
    const time = now / 1000;
    const delta = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
    lastFrameAt = now;
    const pulse = music.pulse.value;
    const barFlash = music.pulse.downbeat ? pulse : pulse * 0.35;
    const energies = [music.low, music.mids, music.highs];
    const baseRadius = Math.min(
      Math.max(discRadius(params) + 115, Math.min(canvas.width, canvas.height) * 0.27),
      410
    );

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";

    for (let orbit = 0; orbit < 3; orbit += 1) {
      const energy = energies[orbit];
      const direction = orbit === 1 ? -1 : 1;
      // Speed follows the music's energy, eased: no jolts.
      const speed = 0.16 + orbit * 0.06 + energy * 0.26 + pulse * 0.08;
      phases[orbit] += direction * speed * delta;

      // Bass hits swell the orbits (the inner one most), the same amount every hit.
      const swell = orbit === 0 ? music.breath * 40 + music.low * 10 + pulse * 20 : music.breath * 16 + music.low * 4 + pulse * 8;
      const radiusX = baseRadius * (0.8 + orbit * 0.3) + swell + energy * 20;
      const ellipticity = 0.42 + orbit * 0.07 + music.mids * (orbit === 1 ? 0.1 : 0.04);
      const radiusY = radiusX * ellipticity;
      const rotation =
        -0.66 + orbit * 0.59 +
        Math.sin(time * 0.05 + orbit * 1.4) * 0.035 +
        (music.mids - 0.4) * (orbit - 1) * 0.12;
      const orbitColor = glowColor(gradientColors, orbit);

      // The orbit line: faint, brighter with its band and on the bar's first beat.
      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(rotation);
      ctx.strokeStyle = colorWithAlpha(orbitColor, 0.07 + energy * 0.2 + barFlash * 0.22);
      ctx.lineWidth = 0.8 + energy * 0.7;
      ctx.beginPath();
      ctx.ellipse(0, 0, radiusX, radiusY, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const bodyCount = orbit === 0 ? 1 : orbit === 1 ? 2 : 3;
      for (let body = 0; body < bodyCount; body += 1) {
        const angle = phases[orbit] + (body / bodyCount) * Math.PI * 2;
        const point = orbitalPoint(centerX, centerY, radiusX, radiusY, rotation, angle);
        const color = glowColor(gradientColors, orbit + body);
        const size = 2.6 + orbit * 0.4 + energy * 3.2 + point.depth * 1.4 + (orbit === 0 ? pulse * 2.4 : 0);

        // Comet tail: segments that thin and fade towards the end.
        const tail = 0.32 + music.highs * 0.42 + energy * 0.18;
        const steps = 22;
        let previous = point;
        for (let step = 1; step <= steps; step += 1) {
          const t = step / steps;
          const tailPoint = orbitalPoint(centerX, centerY, radiusX, radiusY, rotation, angle - direction * t * tail);
          ctx.strokeStyle = colorWithAlpha(color, (1 - t) * (0.32 + energy * 0.3));
          ctx.lineWidth = Math.max(0.5, size * 0.9 * (1 - t));
          ctx.beginPath();
          ctx.moveTo(previous.x, previous.y);
          ctx.lineTo(tailPoint.x, tailPoint.y);
          ctx.stroke();
          previous = tailPoint;
        }

        drawBody(ctx, point.x, point.y, size, color, 0.65 + point.depth * 0.35);
      }
    }

    // A soft glow filling the space just around the artwork.
    const glowRadius = ALBUM_RADIUS + 60 + music.breath * 80 + pulse * 22;
    const glow = ctx.createRadialGradient(centerX, centerY, ALBUM_RADIUS, centerX, centerY, glowRadius);
    glow.addColorStop(0, colorWithAlpha(glowColor(gradientColors, 1), 0.1 + music.breath * 0.22));
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(centerX, centerY, glowRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawAlbumDisc(params);
  },
};
