import { Visualizer, VisualizerParams } from "./types";
import { drawAlbumDisc } from "./visualizerUtils";
import {
  ALBUM_RADIUS,
  MAX_BAR_LENGTH,
  BASS_THUMP_DURATION,
  BASS_THUMP_SCALE_MIN,
} from "../constants";

const BAND_COUNT = 25;
const smoothedBands = Array.from({ length: BAND_COUNT }, () => 0);

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

export const lineWaveVisualizer: Visualizer = {
  name: "Line Wave",
  description: "Smooth waveform line visualization",
  draw: (params: VisualizerParams) => {
    const { ctx, canvas, bands, config, albumImage, lastRippleTrigger } = params;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const width = canvas.width;
    const height = canvas.height;

    // Draw waveform line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Create waveform from frequency bands
    const numPoints = 200;
    const waveHeight = height * 0.3;
    const centerYPos = centerY;

    // Smooth once per bucket per frame. Updating directly at every path point
    // made the waveform twitch when the analyser delivered a new 60 ms sample.
    for (let index = 0; index < BAND_COUNT; index += 1) {
      const target = Math.min(Math.max(bands[`bucket${index + 1}`] || 0, 0), MAX_BAR_LENGTH);
      smoothedBands[index] += (target - smoothedBands[index]) * 0.16;
    }

    ctx.beginPath();
    for (let i = 0; i <= numPoints; i++) {
      const x = (i / numPoints) * width;
      const bandPosition = (i / numPoints) * (BAND_COUNT - 1);
      const bandIndex = Math.floor(bandPosition);
      const nextBandIndex = Math.min(bandIndex + 1, BAND_COUNT - 1);
      const amplitude = lerp(
        smoothedBands[bandIndex],
        smoothedBands[nextBandIndex],
        bandPosition - bandIndex
      );
      const y = centerYPos + (amplitude / 100) * waveHeight * Math.sin((i / numPoints) * Math.PI * 4);
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    // Explicit under-stroke avoids persistent canvas shadow state.
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 11;
    ctx.stroke();
    ctx.restore();
    ctx.stroke();

    // Draw album cover with bass thump effect
    if (albumImage) {
      let scale = 1;
      if (config.bassThump) {
        const nowTime = performance.now();
        const bassDelta = nowTime - lastRippleTrigger;
        if (bassDelta < BASS_THUMP_DURATION) {
          const half = BASS_THUMP_DURATION / 2;
          scale =
            bassDelta < half
              ? 1 - 0.05 * (bassDelta / half)
              : BASS_THUMP_SCALE_MIN + 0.1 * ((bassDelta - half) / half);
        }
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, ALBUM_RADIUS, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(centerX, centerY);
      ctx.scale(scale, scale);
      ctx.drawImage(
        albumImage,
        -ALBUM_RADIUS,
        -ALBUM_RADIUS,
        ALBUM_RADIUS * 2,
        ALBUM_RADIUS * 2
      );
      ctx.restore();
    } else {
      drawAlbumDisc(params);
    }
  },
};

