import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { colorWithAlpha, drawAlbumDisc, paletteColor } from "./visualizerUtils";
import { getAudioResponse } from "./audioResponse";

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

export const orbitalSystemVisualizer: Visualizer = {
  name: "Orbital Choreography",
  description: "Bass, mids, and treble visibly direct three spacious orbital systems",
  draw: (params) => {
    const { ctx, canvas, bands, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const now = performance.now();
    const time = now / 1000;
    const delta = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
    lastFrameAt = now;
    const audio = getAudioResponse(bands);
    const energies = [audio.bass, audio.mids, audio.highs];
    const baseRadius = Math.min(
      Math.max(ALBUM_RADIUS + 115, Math.min(canvas.width, canvas.height) * 0.27),
      410
    );

    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (let orbit = 0; orbit < 3; orbit += 1) {
      const energy = energies[orbit];
      const direction = orbit === 1 ? -1 : 1;
      const speed = 0.18 + orbit * 0.07 + energy * 0.34 + audio.transient * 0.16;
      phases[orbit] += direction * speed * delta;

      const bassExpansion = orbit === 0 ? audio.bass * 72 : audio.bass * 25;
      const radiusX = baseRadius * (0.8 + orbit * 0.3) + bassExpansion + energy * 26;
      const ellipticity = 0.42 + orbit * 0.07 + audio.mids * (orbit === 1 ? 0.13 : 0.055);
      const radiusY = radiusX * ellipticity;
      const rotation =
        -0.66 + orbit * 0.59 +
        Math.sin(time * 0.05 + orbit * 1.4) * 0.035 +
        audio.mids * (orbit - 1) * 0.16;
      const orbitColor = paletteColor(gradientColors, orbit);

      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(rotation);
      ctx.strokeStyle = colorWithAlpha(orbitColor, 0.09 + energy * 0.34);
      ctx.lineWidth = 0.9 + energy * 1.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, radiusX, radiusY, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const bodyCount = orbit === 0 ? 1 : orbit === 1 ? 2 : 3;
      for (let body = 0; body < bodyCount; body += 1) {
        const angle = phases[orbit] + (body / bodyCount) * Math.PI * 2;
        const point = orbitalPoint(centerX, centerY, radiusX, radiusY, rotation, angle);
        const color = paletteColor(gradientColors, orbit + body);
        const bodySize = 3.8 + orbit * 0.6 + energy * 8 + point.depth * 1.8;
        const trailLength = 0.18 + audio.highs * 0.38 + energy * 0.14;

        ctx.beginPath();
        for (let step = 14; step >= 0; step -= 1) {
          const trailAngle = angle - direction * (step / 14) * trailLength;
          const trail = orbitalPoint(centerX, centerY, radiusX, radiusY, rotation, trailAngle);
          if (step === 14) ctx.moveTo(trail.x, trail.y);
          else ctx.lineTo(trail.x, trail.y);
        }
        ctx.strokeStyle = colorWithAlpha(color, 0.08 + audio.highs * 0.35 + energy * 0.22);
        ctx.lineWidth = Math.max(0.8, bodySize * 0.44);
        ctx.lineCap = "round";
        ctx.stroke();

        ctx.fillStyle = colorWithAlpha(color, 0.58 + point.depth * 0.36);
        ctx.shadowBlur = 12 + audio.highs * 24 + energy * 16 + point.depth * 5;
        ctx.shadowColor = colorWithAlpha(color, 0.84);
        ctx.beginPath();
        ctx.arc(point.x, point.y, bodySize, 0, Math.PI * 2);
        ctx.fill();

        if (body === 0) {
          ctx.strokeStyle = colorWithAlpha(color, 0.18 + energy * 0.4);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(point.x, point.y, bodySize + 7 + audio.transient * 13, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    ctx.shadowBlur = 0;
    const pulseRadius = ALBUM_RADIUS + 68 + audio.bass * 78 + audio.transient * 24;
    const pulse = ctx.createRadialGradient(centerX, centerY, ALBUM_RADIUS, centerX, centerY, pulseRadius);
    pulse.addColorStop(0, colorWithAlpha(paletteColor(gradientColors, 1), 0.14 + audio.bass * 0.24));
    pulse.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = pulse;
    ctx.beginPath();
    ctx.arc(centerX, centerY, pulseRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawAlbumDisc(params);
  },
};
