import { ALBUM_RADIUS } from "../constants";
import { Visualizer } from "./types";
import { colorWithAlpha, drawAlbumDisc, paletteColor } from "./visualizerUtils";
import { getAudioResponse, sampleSpectrum } from "./audioResponse";

export const auroraRibbonsVisualizer: Visualizer = {
  name: "Spectral Veil",
  description: "Glasslike veils map the full spectrum into visible traveling motion",
  draw: (params) => {
    const { ctx, canvas, bands, gradientColors } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const time = performance.now() / 1000;
    const audio = getAudioResponse(bands);
    const reach = Math.min(canvas.width * 0.48, 760);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineJoin = "round";

    for (let sideIndex = 0; sideIndex < 2; sideIndex += 1) {
      const direction = sideIndex === 0 ? -1 : 1;
      for (let layer = 0; layer < 3; layer += 1) {
        const roleEnergy = layer === 0 ? audio.bass : layer === 1 ? audio.mids : audio.highs;
        const color = paletteColor(gradientColors, layer + sideIndex);
        const anchorX = centerX + direction * (ALBUM_RADIUS - 8);
        const anchorY = centerY + (layer - 1) * 48;
        const points: Array<{ x: number; y: number; thickness: number }> = [];
        const segments = 64;

        for (let point = 0; point <= segments; point += 1) {
          const progress = point / segments;
          const eased = 1 - Math.pow(1 - progress, 1.4);
          const localFrequency = sampleSpectrum(
            audio.spectrum,
            sideIndex === 0 ? 1 - progress : progress
          );
          const x = anchorX + direction * eased * reach;
          const envelope = Math.sin(progress * Math.PI);
          const traveling = Math.sin(progress * Math.PI * 2.2 - time * (0.42 + layer * 0.12) + layer * 1.75);
          const detailed = Math.sin(progress * Math.PI * 6 - time * 0.24 + sideIndex) * audio.highs;
          const amplitude = 13 + roleEnergy * 62 + localFrequency * 48;
          const y = anchorY + (traveling + detailed * 0.28) * amplitude * envelope;
          const thickness =
            (8 + audio.bass * 13 + roleEnergy * 17 + localFrequency * 12) * envelope;
          points.push({ x, y, thickness });
        }

        const fill = ctx.createLinearGradient(anchorX, anchorY, anchorX + direction * reach, anchorY);
        fill.addColorStop(0, colorWithAlpha(color, 0.38 + roleEnergy * 0.2));
        fill.addColorStop(0.5, colorWithAlpha(paletteColor(gradientColors, layer + 1), 0.14 + roleEnergy * 0.2));
        fill.addColorStop(1, colorWithAlpha(color, 0));

        ctx.beginPath();
        points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y - point.thickness);
          else ctx.lineTo(point.x, point.y - point.thickness);
        });
        for (let index = points.length - 1; index >= 0; index -= 1) {
          const point = points[index];
          ctx.lineTo(point.x, point.y + point.thickness);
        }
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.shadowBlur = 9 + roleEnergy * 22;
        ctx.shadowColor = colorWithAlpha(color, 0.35);
        ctx.fill();

        ctx.beginPath();
        points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        ctx.strokeStyle = colorWithAlpha(color, 0.23 + roleEnergy * 0.52);
        ctx.lineWidth = 1 + roleEnergy * 2;
        ctx.stroke();

      }
    }
    ctx.restore();

    drawAlbumDisc(params);
  },
};
