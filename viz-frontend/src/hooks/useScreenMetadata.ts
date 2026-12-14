import { useEffect, useState } from "react";
import type { Worker as TesseractWorker } from "tesseract.js";
import { Song } from "../types";
import { recordDiagnostic, recordDiagnosticCapture } from "../diagnostics";
import { validateMetadata } from "../metadataValidation";
import { getArtRegions, getPlayerLayout, type ArtRegion, type PlayerLayout } from "../screenLayout";
import { shouldStageArtwork } from "../screenMetadataState";

export type ScreenMetadataStatus = "idle" | "reading" | "ready" | "error";

const SAMPLE_INTERVAL_MS = 750;
const OCR_FOCUS_SETTLE_MS = 2500;
const OCR_RETRY_MS = 1400;
const OCR_MAX_ATTEMPTS = 8;
const PRESENTATION_TIMEOUT_MS = 8000;
const ANALYSIS_SIZE = 32;
const ART_CHANGE_THRESHOLD = 8;
const MIN_ART_VARIANCE = 14;
const STABLE_FRAME_THRESHOLD = 3.5;
const REQUIRED_STABLE_SAMPLES = 2;
const FRAME_STABLE_SAMPLES = 3;
const COMPACT_STABLE_SAMPLES = 3;
// Spotify often collapses Now Playing to its compact player as soon as the
// shared tab loses focus. Once that thumbnail has stayed unchanged across
// three samples, do not leave the canvas empty while waiting on the center.
const COMPACT_FALLBACK_DELAY_MS = 2250;
const COMPACT_RECOVERY_DELAY_MS = 3500;
const ART_SEARCH_DIAGNOSTIC_MS = 10000;

const initialSong: Song = {
  title: "",
  artists: "",
  album_cover: "",
  progress: -1,
  is_playing: false,
};

function cleanOcrLine(line: string): string {
  return line
    .replace(/[|_[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, "")
    .trim();
}

const MEDIA_CONTEXT = new RegExp(
  "(?:(?:official\\s+)?music\\s*video|official\\s+video|lyric\\s+video|visuali[sz]er|video\\s*clip)",
  "iu"
);

/** Strip Spotify list indices and video-format context when an artist follows. */
export function normalizeArtistLine(line: string): string {
  const withoutOrdinal = line
    .replace(/^\s*\d+\s*[).:]\s*/, "")
    .replace(/^\s*\d\s+(?=\p{L})/u, "")
    .trim();
  const mediaMatch = MEDIA_CONTEXT.exec(withoutOrdinal);
  if (!mediaMatch || mediaMatch.index > 18) return withoutOrdinal;
  const artist = withoutOrdinal
    .slice(mediaMatch.index + mediaMatch[0].length)
    .replace(/^[\s\-–—:·•|«»‹›]+/u, "")
    .trim();
  return (artist.match(/\p{L}/gu)?.length ?? 0) >= 2 ? artist : withoutOrdinal;
}

function imageVariance(data: Uint8ClampedArray): number {
  let total = 0;
  let totalSquared = 0;
  const count = data.length / 4;
  for (let index = 0; index < data.length; index += 4) {
    const value = (data[index] + data[index + 1] + data[index + 2]) / 3;
    total += value;
    totalSquared += value * value;
  }
  const average = total / count;
  return Math.sqrt(Math.max(0, totalSquared / count - average * average));
}

function imageDifference(
  previous: Uint8ClampedArray,
  current: Uint8ClampedArray
): number {
  let total = 0;
  for (let index = 0; index < current.length; index += 4) {
    total += Math.abs(current[index] - previous[index]);
    total += Math.abs(current[index + 1] - previous[index + 1]);
    total += Math.abs(current[index + 2] - previous[index + 2]);
  }
  return total / ((current.length / 4) * 3);
}

function detailedBlockRatio(data: Uint8ClampedArray, size: number): number {
  const blockCount = 4;
  const blockSize = size / blockCount;
  let detailedBlocks = 0;

  for (let blockY = 0; blockY < blockCount; blockY += 1) {
    for (let blockX = 0; blockX < blockCount; blockX += 1) {
      const values: number[] = [];
      for (let y = blockY * blockSize; y < (blockY + 1) * blockSize; y += 1) {
        for (let x = blockX * blockSize; x < (blockX + 1) * blockSize; x += 1) {
          const index = (y * size + x) * 4;
          values.push((data[index] + data[index + 1] + data[index + 2]) / 3);
        }
      }
      const average = values.reduce((sum, value) => sum + value, 0) / values.length;
      const variance = Math.sqrt(
        values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
          values.length
      );
      if (variance >= 9) detailedBlocks += 1;
    }
  }

  return detailedBlocks / (blockCount * blockCount);
}

function prepareTextCrop(
  video: HTMLVideoElement,
  layout: PlayerLayout
): HTMLCanvasElement {
  // Scale from the captured frame, not the viewer's monitor. Low-resolution
  // shares need more enlargement, while 4K should not make a giant bitmap.
  const scale = Math.max(2, Math.min(5, Math.round(360 / layout.textHeight)));
  const canvas = document.createElement("canvas");
  canvas.width = layout.textWidth * scale;
  canvas.height = layout.textHeight * scale;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return canvas;

  context.drawImage(
    video,
    layout.textX,
    layout.textY,
    layout.textWidth,
    layout.textHeight,
    0,
    0,
    canvas.width,
    canvas.height
  );

  // Derive contrast from this frame because Spotify's album-based background
  // can range from nearly black to very bright.
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  let luminanceTotal = 0;
  let luminanceSquaredTotal = 0;
  const pixelCount = image.data.length / 4;
  for (let index = 0; index < image.data.length; index += 4) {
    const luminance =
      image.data[index] * 0.2126 +
      image.data[index + 1] * 0.7152 +
      image.data[index + 2] * 0.0722;
    luminanceTotal += luminance;
    luminanceSquaredTotal += luminance * luminance;
  }
  const averageLuminance = luminanceTotal / pixelCount;
  const luminanceDeviation = Math.sqrt(
    Math.max(0, luminanceSquaredTotal / pixelCount - averageLuminance ** 2)
  );
  const threshold = Math.min(
    250,
    averageLuminance + Math.max(12, luminanceDeviation * 0.65)
  );

  for (let index = 0; index < image.data.length; index += 4) {
    const luminance =
      image.data[index] * 0.2126 +
      image.data[index + 1] * 0.7152 +
      image.data[index + 2] * 0.0722;
    const value = luminance > threshold ? 0 : 255;
    image.data[index] = value;
    image.data[index + 1] = value;
    image.data[index + 2] = value;
    image.data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function prepareOcrDiagnosticFrame(
  video: HTMLVideoElement,
  textCanvas: HTMLCanvasElement
): HTMLCanvasElement {
  const width = Math.min(960, video.videoWidth);
  const overviewHeight = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
  const cropHeight = Math.max(1, Math.round(textCanvas.height * width / textCanvas.width));
  const separator = 6;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = overviewHeight + separator + cropHeight;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight, 0, 0, width, overviewHeight);
  context.fillStyle = "#ff4fa3";
  context.fillRect(0, overviewHeight, width, separator);
  context.drawImage(textCanvas, 0, 0, textCanvas.width, textCanvas.height, 0, overviewHeight + separator, width, cropHeight);
  return canvas;
}

export function useScreenMetadata(captureStream: MediaStream | null): {
  song: Song;
  available: boolean;
  status: ScreenMetadataStatus;
  error: string | null;
} {
  const [song, setSong] = useState<Song>(initialSong);
  const [available, setAvailable] = useState(false);
  const [status, setStatus] = useState<ScreenMetadataStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const videoTrack = captureStream?.getVideoTracks()[0];
    if (!captureStream || !videoTrack) {
      setAvailable(false);
      setStatus("idle");
      return;
    }

    let cancelled = false;
    let sampleInterval = 0;
    let pendingOcrTimeout = 0;
    let ocrBusy = false;
    let hasAlbumArt = false;
    const candidateArt = new Map<ArtRegion["id"], Uint8ClampedArray>();
    const candidateStableSamples = new Map<ArtRegion["id"], number>();
    const bestRegionScores = new Map<ArtRegion["id"], { variance: number; detail: number }>();
    let committedArt: Uint8ClampedArray | null = null;
    let pendingArt: Uint8ClampedArray | null = null;
    let pendingAlbumCover = "";
    let pendingArtRegion: ArtRegion["id"] | null = null;
    let ocrCandidateKey = "";
    let ocrCandidateSamples = 0;
    let ocrAttempts = 0;
    let metadataConfirmed = false;
    let confirmedMetadataKey = "";
    let activeArtRegion: ArtRegion["id"] | null = null;
    let compactRecoveryArmedAt = 0;
    let lastCenterQualifiedAt = 0;
    let lastFrameKey = "";
    let stableFrameSamples = 0;
    const readingStartedAt = performance.now();
    let presentationDeadlineAt = readingStartedAt + PRESENTATION_TIMEOUT_MS;
    let presentationTimeout = 0;
    let artSearchDiagnosticTimeout = 0;
    let workerPromise: Promise<TesseractWorker> | null = null;
    const video = document.createElement("video");
    const analysisCanvas = document.createElement("canvas");
    const artCanvas = document.createElement("canvas");
    analysisCanvas.width = ANALYSIS_SIZE;
    analysisCanvas.height = ANALYSIS_SIZE;
    artCanvas.width = 512;
    artCanvas.height = 512;
    const analysisContext = analysisCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    const artContext = artCanvas.getContext("2d");

    setSong(initialSong);
    setAvailable(false);
    setStatus("reading");
    setError(null);
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([videoTrack]);

    const getWorker = async (): Promise<TesseractWorker> => {
      if (!workerPromise) {
        workerPromise = import("tesseract.js").then(async ({ createWorker, PSM }) => {
          const worker = await createWorker("eng");
          await worker.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
            preserve_interword_spaces: "1",
          });
          return worker;
        });
      }
      return workerPromise;
    };

    const commitMetadataFallback = (reason: string) => {
      if (cancelled || metadataConfirmed) return;
      if (ocrBusy && reason === "deadline") {
        window.clearTimeout(presentationTimeout);
        presentationTimeout = window.setTimeout(
          () => commitMetadataFallback(reason),
          800
        );
        return;
      }
      const stagedCover = pendingAlbumCover;
      if (pendingArt) {
        committedArt = pendingArt;
        activeArtRegion = pendingArtRegion;
      }
      pendingArt = null;
      pendingAlbumCover = "";
      pendingArtRegion = null;
      metadataConfirmed = true;
      setSong((current) => ({
        ...current,
        title: "",
        artists: "",
        album_cover: stagedCover || current.album_cover,
        is_playing: true,
      }));
      setAvailable(true);
      setStatus("ready");
      recordDiagnostic("ocr-metadata-fallback", {
        reason,
        attempts: ocrAttempts,
        albumLoaded: hasAlbumArt,
      });
    };

    const runOcr = async () => {
      if (cancelled || ocrBusy || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      ocrBusy = true;
      ocrAttempts += 1;
      let retryAfterRun = true;
      let nextRetryDelay = OCR_RETRY_MS;
      try {
        const layout = getPlayerLayout(video.videoWidth, video.videoHeight);
        const textCanvas = prepareTextCrop(video, layout);
        const diagnosticFrame = prepareOcrDiagnosticFrame(video, textCanvas);
        const worker = await getWorker();
        const result = await worker.recognize(textCanvas);
        if (cancelled) return;
        const lines = result.data.text
          .split(/\r?\n/)
          .map(cleanOcrLine)
          .filter((line) => line.length > 1);
        recordDiagnosticCapture("ocr-attempt", diagnosticFrame, {
          attempt: ocrAttempts,
          rawText: result.data.text,
          lines,
          confidence: Math.round(result.data.confidence),
          frame: `${video.videoWidth}x${video.videoHeight}`,
        });
        if (lines.length >= 2) {
          const rawTitle = lines[0];
          const rawArtists = lines.slice(1, 3).join(" · ");
          const normalizedArtists = normalizeArtistLine(rawArtists);
          const validated = validateMetadata(rawTitle, normalizedArtists, result.data.confidence);
          if (!validated.valid) {
            recordDiagnostic("ocr-metadata-rejected", {
              rawTitle,
              rawArtists,
              confidence: Math.round(result.data.confidence),
              reason: validated.reason,
            });
            return;
          }
          const { title, artists } = validated;
          if (artists !== rawArtists) {
            recordDiagnostic("ocr-media-label-normalized", { rawArtists, artists });
          }
          const candidateKey = `${title}\n${artists}`.toLocaleLowerCase();

          if (candidateKey === ocrCandidateKey) {
            ocrCandidateSamples += 1;
          } else {
            ocrCandidateKey = candidateKey;
            ocrCandidateSamples = 1;
          }

          if (ocrCandidateSamples < validated.requiredSamples) {
            nextRetryDelay = 600;
            return;
          }

          if (confirmedMetadataKey && candidateKey !== confirmedMetadataKey) {
            compactRecoveryArmedAt = performance.now();
          }
          confirmedMetadataKey = candidateKey;
          const stagedCover = pendingAlbumCover;
          if (pendingArt) {
            committedArt = pendingArt;
            activeArtRegion = pendingArtRegion;
          }
          pendingArt = null;
          pendingAlbumCover = "";
          pendingArtRegion = null;
          setSong((current) => ({
            ...current,
            title,
            artists,
            album_cover: stagedCover || current.album_cover,
            is_playing: true,
          }));
          setAvailable(true);
          recordDiagnostic("ocr-metadata-confirmed", {
            title,
            rawArtists,
            artists,
            confidence: Math.round(result.data.confidence),
          });
          setStatus("ready");
          metadataConfirmed = true;
        }
      } catch (reason) {
        if (!cancelled) {
          retryAfterRun = false;
          setError(reason instanceof Error ? reason.message : "Screen text could not be read.");
          // A deterministic fallback is a valid terminal presentation state.
          commitMetadataFallback("ocr-error");
        }
      } finally {
        ocrBusy = false;
        // Focus changes and UI animation can spoil an individual frame. Keep
        // trying until the same two-line label has been confirmed twice.
        if (!cancelled && retryAfterRun && !metadataConfirmed) {
          if (
            ocrAttempts >= OCR_MAX_ATTEMPTS ||
            performance.now() >= presentationDeadlineAt
          ) {
            commitMetadataFallback(
              ocrAttempts >= OCR_MAX_ATTEMPTS ? "attempt-limit" : "deadline"
            );
          } else {
            queueOcr(nextRetryDelay);
          }
        }
      }
    };

    function queueOcr(delay = 450) {
      window.clearTimeout(pendingOcrTimeout);
      pendingOcrTimeout = window.setTimeout(() => void runOcr(), delay);
    }

    const sampleAlbumArt = () => {
      if (
        cancelled ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !analysisContext ||
        !artContext ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        return;
      }

      const frameKey = video.videoWidth + "x" + video.videoHeight;
      if (frameKey !== lastFrameKey) {
        if (lastFrameKey) {
          recordDiagnostic("screen-frame-layout-change", {
            from: lastFrameKey,
            to: frameKey,
          });
        }
        lastFrameKey = frameKey;
        stableFrameSamples = 1;
        candidateArt.clear();
        candidateStableSamples.clear();
        return;
      }
      stableFrameSamples += 1;
      if (stableFrameSamples < FRAME_STABLE_SAMPLES) return;

      const now = performance.now();
      const layout = getPlayerLayout(video.videoWidth, video.videoHeight);
      const regions = getArtRegions(layout, video.videoWidth, video.videoHeight);

      const qualified: Array<{
        region: ArtRegion;
        pixels: Uint8ClampedArray;
        variance: number;
        detail: number;
      }> = [];

      for (const region of regions) {
        analysisContext.clearRect(0, 0, ANALYSIS_SIZE, ANALYSIS_SIZE);
        analysisContext.drawImage(
          video,
          region.x,
          region.y,
          region.size,
          region.size,
          0,
          0,
          ANALYSIS_SIZE,
          ANALYSIS_SIZE
        );
        const rawPixels = analysisContext.getImageData(
          0,
          0,
          ANALYSIS_SIZE,
          ANALYSIS_SIZE
        ).data;
        const pixels = new Uint8ClampedArray(rawPixels);
        const variance = imageVariance(pixels);
        const detail = detailedBlockRatio(pixels, ANALYSIS_SIZE);
        const previousScore = bestRegionScores.get(region.id);
        if (!previousScore || variance * detail > previousScore.variance * previousScore.detail) {
          bestRegionScores.set(region.id, { variance, detail });
        }
        if (variance < MIN_ART_VARIANCE || detail < 0.4) {
          candidateArt.delete(region.id);
          candidateStableSamples.delete(region.id);
          continue;
        }

        const previousCandidate = candidateArt.get(region.id);
        const stableSamples = previousCandidate &&
          imageDifference(previousCandidate, pixels) < STABLE_FRAME_THRESHOLD
          ? (candidateStableSamples.get(region.id) ?? 1) + 1
          : 1;
        candidateArt.set(region.id, pixels);
        candidateStableSamples.set(region.id, stableSamples);

        const isCompactRegion = region.id === "compact-bottom-left";
        const requiredSamples = isCompactRegion
          ? COMPACT_STABLE_SAMPLES
          : REQUIRED_STABLE_SAMPLES;
        if (stableSamples < requiredSamples) continue;
        if (!isCompactRegion) lastCenterQualifiedAt = now;

        if (isCompactRegion) {
          const initialFallbackReady = !hasAlbumArt &&
            now - readingStartedAt >= COMPACT_FALLBACK_DELAY_MS &&
            now - lastCenterQualifiedAt >= COMPACT_RECOVERY_DELAY_MS;
          const trackRecoveryReady = compactRecoveryArmedAt > 0 &&
            now - compactRecoveryArmedAt >= COMPACT_RECOVERY_DELAY_MS &&
            now - lastCenterQualifiedAt >= COMPACT_RECOVERY_DELAY_MS;
          if (!initialFallbackReady && !trackRecoveryReady) continue;
        }

        qualified.push({ region, pixels, variance, detail });
      }

      if (qualified.length === 0) return;
      // Once a layout has produced real artwork, keep sampling that same
      // region while it remains valid. On first detection, wait for all
      // regions and choose the strongest image instead of accepting whichever
      // overlapping crop happened to stabilize first.
      const lockedCandidate = activeArtRegion
        ? qualified.find(({ region }) => region.id === activeArtRegion)
        : undefined;
      const strongestCandidate = qualified.reduce((best, candidate) =>
        candidate.variance * candidate.detail > best.variance * best.detail
          ? candidate
          : best
      );
      const strongestScore = strongestCandidate.variance * strongestCandidate.detail;
      const lockedScore = lockedCandidate
        ? lockedCandidate.variance * lockedCandidate.detail
        : 0;
      const selected = lockedCandidate && lockedScore >= strongestScore * 0.82
        ? lockedCandidate
        : strongestCandidate;
      const { region, pixels, variance, detail } = selected;
      const comparisonArt = pendingArt || committedArt;
      if (comparisonArt && imageDifference(comparisonArt, pixels) < ART_CHANGE_THRESHOLD) {
        return;
      }

      const replacingArtwork = shouldStageArtwork(
        committedArt !== null,
        confirmedMetadataKey
      );
      const startsNewMetadataCycle = pendingArt === null;
      const nextArt = new Uint8ClampedArray(pixels);
      activeArtRegion = region.id;
      compactRecoveryArmedAt = 0;
      if (startsNewMetadataCycle) {
        ocrCandidateKey = "";
        ocrCandidateSamples = 0;
        ocrAttempts = 0;
        metadataConfirmed = false;
        // Artwork can appear after metadata has already been confirmed. Every
        // newly detected cover starts a fresh OCR cycle, regardless of whether
        // an earlier cover was committed.
        presentationDeadlineAt = now + PRESENTATION_TIMEOUT_MS;
        window.clearTimeout(presentationTimeout);
        presentationTimeout = window.setTimeout(
          () => commitMetadataFallback("deadline"),
          PRESENTATION_TIMEOUT_MS
        );
      }

      artContext.clearRect(0, 0, artCanvas.width, artCanvas.height);
      artContext.drawImage(
        video,
        region.x,
        region.y,
        region.size,
        region.size,
        0,
        0,
        artCanvas.width,
        artCanvas.height
      );
      recordDiagnosticCapture("art-selection", artCanvas, {
        region: region.id,
        variance: Math.round(variance * 10) / 10,
        detail: Math.round(detail * 100) / 100,
        frame: frameKey,
      });
      const albumCover = artCanvas.toDataURL("image/jpeg", 0.95);
      hasAlbumArt = true;
      recordDiagnostic(replacingArtwork ? "screen-art-candidate" : "screen-art-confirmed", {
        region: region.id,
        variance: Math.round(variance * 10) / 10,
        detail: Math.round(detail * 100) / 100,
        frame: frameKey,
        activeRegion: activeArtRegion,
      });
      if (replacingArtwork) {
        pendingArt = nextArt;
        pendingAlbumCover = albumCover;
        pendingArtRegion = region.id;
        setStatus("reading");
      } else {
        committedArt = nextArt;
        setSong((current) => ({
          ...current,
          album_cover: albumCover,
          is_playing: true,
        }));
        setAvailable(true);
        setStatus("reading");
      }
      if (startsNewMetadataCycle) queueOcr(OCR_FOCUS_SETTLE_MS);
    };


    const startReading = () => {
      sampleAlbumArt();
      sampleInterval = window.setInterval(sampleAlbumArt, SAMPLE_INTERVAL_MS);
      // Text recognition must not depend on finding a large centered cover.
      queueOcr(OCR_FOCUS_SETTLE_MS);
      presentationTimeout = window.setTimeout(
        () => commitMetadataFallback("deadline"),
        PRESENTATION_TIMEOUT_MS
      );
      artSearchDiagnosticTimeout = window.setTimeout(() => {
        if (cancelled || hasAlbumArt) return;
        recordDiagnostic("screen-art-search-timeout", {
          frame: video.videoWidth + "x" + video.videoHeight,
          regions: Object.fromEntries(
            [...bestRegionScores].map(([id, score]) => [id, {
              variance: Math.round(score.variance * 10) / 10,
              detail: Math.round(score.detail * 100) / 100,
            }])
          ),
        });
        setAvailable(true);
      }, ART_SEARCH_DIAGNOSTIC_MS);
    };

    video.addEventListener("loadeddata", startReading, { once: true });
    video.play().catch((reason: unknown) => {
      if (!cancelled) {
        setError(reason instanceof Error ? reason.message : "Shared video could not start.");
        setStatus("error");
      }
    });

    return () => {
      cancelled = true;
      window.clearInterval(sampleInterval);
      window.clearTimeout(pendingOcrTimeout);
      window.clearTimeout(presentationTimeout);
      window.clearTimeout(artSearchDiagnosticTimeout);
      video.pause();
      video.srcObject = null;
      void workerPromise?.then((worker) => worker.terminate()).catch(() => {});
    };
  }, [captureStream]);

  return { song, available, status, error };
}
