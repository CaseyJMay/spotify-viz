import { Visualizer } from "./types";
import { getAudioResponse } from "./audioResponse";
import { colorWithAlpha, drawAlbumDisc, paletteColor } from "./visualizerUtils";

const BAND_COUNT = 25;
const MAX_ACTIVE_BARS = 7;
const MAX_RETAINED_BARS = 30;
const MIN_START_THRESHOLD = 0.56;
const MAX_START_THRESHOLD = 0.82;
const ATTACK_HOLD_MS = 65;
const RELEASE_HOLD_MS = 110;
const TRAIL_LIFETIME_MS = 1450;
const MAX_TRAIL_HEIGHT_RATIO = 0.24;

interface FrequencyBar {
  bucket: number;
  startedAt: number;
  endedAt: number | null;
  quietSince: number;
  peak: number;
  body: number;
}

const bars: FrequencyBar[] = [];
const activeBars: Array<FrequencyBar | null> = Array.from(
  { length: BAND_COUNT },
  () => null
);
const candidateSince = Array.from({ length: BAND_COUNT }, () => 0);
let lastDrawAt = 0;

function selectBuckets(levels: number[]): {
  selected: Set<number>;
  releaseFloor: number;
} {
  const mean = levels.reduce((sum, value) => sum + value, 0) / levels.length;
  const variance =
    levels.reduce((sum, value) => sum + (value - mean) ** 2, 0) / levels.length;
  const deviation = Math.sqrt(variance);
  const startThreshold = Math.min(
    MAX_START_THRESHOLD,
    Math.max(MIN_START_THRESHOLD, mean + deviation * 0.62)
  );
  const releaseFloor = Math.max(0.31, startThreshold * 0.67);

  const ranked = levels
    .map((level, bucket) => ({
      bucket,
      level,
      // A small continuity bonus prevents neighboring buckets from constantly
      // stealing a lane from an already-sounding note.
      score: level + (activeBars[bucket] ? 0.075 : 0),
    }))
    .filter(({ bucket, level }) =>
      level >= (activeBars[bucket] ? releaseFloor : startThreshold)
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_ACTIVE_BARS);

  return {
    selected: new Set(ranked.map(({ bucket }) => bucket)),
    releaseFloor,
  };
}

export const spectrumCascadeVisualizer: Visualizer = {
  name: "Spectrum Cascade",
  description: "Frequency bars rise in lanes, with length showing each sound's sustain",
  draw: (params) => {
    const { ctx, canvas, bands, gradientColors } = params;
    const now = performance.now();

    if (now - lastDrawAt > TRAIL_LIFETIME_MS) {
      bars.length = 0;
      activeBars.fill(null);
      candidateSince.fill(0);
    }
    lastDrawAt = now;

    const audio = getAudioResponse(bands);
    const levels = audio.spectrum;
    const { selected, releaseFloor } = selectBuckets(levels);

    for (let bucket = 0; bucket < BAND_COUNT; bucket += 1) {
      const level = levels[bucket] || 0;
      const active = activeBars[bucket];
      const chosen = selected.has(bucket);

      if (!active) {
        if (!chosen) {
          candidateSince[bucket] = 0;
          continue;
        }
        if (candidateSince[bucket] === 0) candidateSince[bucket] = now;
        if (now - candidateSince[bucket] < ATTACK_HOLD_MS) continue;

        const next: FrequencyBar = {
          bucket,
          startedAt: candidateSince[bucket],
          endedAt: null,
          quietSince: 0,
          peak: level,
          body: level,
        };
        bars.push(next);
        activeBars[bucket] = next;
        candidateSince[bucket] = 0;
        continue;
      }

      active.peak = Math.max(active.peak * 0.997, level);
      active.body += (level - active.body) * (level > active.body ? 0.3 : 0.075);

      if (!chosen || level <= releaseFloor) {
        if (active.quietSince === 0) active.quietSince = now;
        if (now - active.quietSince >= RELEASE_HOLD_MS) {
          active.endedAt = active.quietSince;
          activeBars[bucket] = null;
        }
      } else {
        active.quietSince = 0;
      }
    }

    const left = canvas.width * 0.055;
    const stageWidth = canvas.width * 0.89;
    const top = -24;
    const sourceY = canvas.height + Math.max(24, canvas.height * 0.035);
    const travelHeight = sourceY - top;
    const pixelsPerMs = travelHeight / TRAIL_LIFETIME_MS;
    const laneWidth = stageWidth / BAND_COUNT;
    const centerX = canvas.width / 2;
    const trailColor = paletteColor(gradientColors, 1);
    const maxTrailHeight = canvas.height * MAX_TRAIL_HEIGHT_RATIO;

    // Cull before drawing and bound total retained geometry during dense music.
    for (let index = bars.length - 1; index >= 0; index -= 1) {
      const bar = bars[index];
      if (bar.endedAt !== null) {
        const tailY = sourceY - (now - bar.endedAt) * pixelsPerMs;
        if (tailY < top - 24) bars.splice(index, 1);
      }
    }
    while (bars.length > MAX_RETAINED_BARS) {
      const releasedIndex = bars.findIndex((bar) => bar.endedAt !== null);
      if (releasedIndex < 0) break;
      bars.splice(releasedIndex, 1);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(left - laneWidth * 0.4, 0, stageWidth + laneWidth * 0.8, canvas.height);
    ctx.clip();

    const beatAura = ctx.createRadialGradient(
      centerX,
      sourceY,
      0,
      centerX,
      sourceY,
      stageWidth * (0.24 + audio.bass * 0.07)
    );
    beatAura.addColorStop(
      0,
      colorWithAlpha(
        paletteColor(gradientColors, 1),
        0.045 + audio.bass * 0.1 + audio.transient * 0.2
      )
    );
    beatAura.addColorStop(
      0.48,
      colorWithAlpha(
        paletteColor(gradientColors, 0),
        0.012 + audio.transient * 0.055
      )
    );
    beatAura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = beatAura;
    ctx.fillRect(left, 0, stageWidth, canvas.height);

    for (const bar of bars) {
      const endAt = bar.endedAt ?? now;
      const headY = sourceY - (now - bar.startedAt) * pixelsPerMs;
      const rawTailY = sourceY - (now - endAt) * pixelsPerMs;
      const tailY = Math.min(rawTailY, headY + maxTrailHeight);
      const visibleTop = Math.max(top, headY);
      const visibleBottom = Math.min(sourceY + 8, tailY);
      if (visibleBottom <= visibleTop) continue;

      const x = left + (bar.bucket + 0.5) * laneWidth;
      const peak = Math.max(0, Math.min(1, bar.peak));
      const width = Math.max(
        1.8,
        Math.min(laneWidth * 0.145, laneWidth * (0.038 + peak * 0.072))
      );
      const releasedAge = bar.endedAt === null ? 0 : now - bar.endedAt;
      const releaseFade = Math.max(0, 1 - releasedAge / (TRAIL_LIFETIME_MS * 0.62));
      const headAge = now - bar.startedAt;
      const visibleDuration = (tailY - headY) / pixelsPerMs;
      const tailAge = Math.max(0, headAge - visibleDuration);
      const phase = bar.bucket * 1.73;
      const headX = x + Math.sin(headAge * 0.0017 + phase) * 4.2;
      const tailX = x + Math.sin(tailAge * 0.0017 + phase) * 2.8;
      const middleX =
        (headX + tailX) / 2 +
        Math.sin((headAge + tailAge) * 0.0011 + phase * 0.7) * 2.1;
      const middleY = (headY + tailY) / 2;

      // A duration bar becomes a restrained particle trail: the path remains
      // data-driven, while the brighter leading point supplies visual life.
      ctx.lineCap = "round";
      ctx.globalAlpha = releaseFade * (0.045 + peak * 0.09);
      ctx.strokeStyle = colorWithAlpha(trailColor, 0.78);
      ctx.lineWidth = width * 2.2;
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.quadraticCurveTo(middleX, middleY, tailX, tailY);
      ctx.stroke();

      ctx.globalAlpha = releaseFade * (0.34 + peak * 0.3);
      ctx.strokeStyle = colorWithAlpha(trailColor, 0.94);
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.quadraticCurveTo(middleX, middleY, tailX, tailY);
      ctx.stroke();

    }

    ctx.globalAlpha = 1;
    ctx.restore();
    drawAlbumDisc(params);
  },
};
