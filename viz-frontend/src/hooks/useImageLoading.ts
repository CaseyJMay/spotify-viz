import { useEffect, useRef, useState } from "react";
import { Song } from "../types";
import { extractPrimaryColors, ensureReadableColors } from "../utils";
import { recordDiagnostic } from "../diagnostics";

// Shown before/without album art (e.g. audio-only mode) so the canvas isn't
// just black. Album colors override this once a track loads.
const PLACEHOLDER_GRADIENT = ["#0f2027", "#203a43", "#2c5364"];

export function useImageLoading(song: Song) {
  const [gradientColors, setGradientColors] = useState<string[]>(PLACEHOLDER_GRADIENT);
  const gradientColorsRef = useRef<string[]>(PLACEHOLDER_GRADIENT);
  const previousGradientColorsRef = useRef<string[]>(PLACEHOLDER_GRADIENT);
  const transitionProgressRef = useRef(0);
  const albumImageRef = useRef<HTMLImageElement | null>(null);
  const artistIconRef = useRef<HTMLImageElement | null>(null);
  const previousAlbumCoverRef = useRef<string | null>(null);
  const previousArtistIconUrlRef = useRef<string | null>(null);
  const songBassBaselineRef = useRef<number>(0);

  // Load album cover and extract colors
  useEffect(() => {
    if (!song.album_cover || previousAlbumCoverRef.current === song.album_cover) return;
    const coverUrl = song.album_cover;
    previousAlbumCoverRef.current = coverUrl;
    songBassBaselineRef.current = 0;
    recordDiagnostic("album-load-start", { url: song.album_cover });

    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = song.album_cover;
    img.onload = () => {
      if (previousAlbumCoverRef.current !== coverUrl) {
        recordDiagnostic("album-load-stale", { url: coverUrl });
        return;
      }
      albumImageRef.current = img;
      recordDiagnostic("album-load-success", {
        url: coverUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
      try {
        const offscreenCanvas = document.createElement("canvas");
        offscreenCanvas.width = img.width;
        offscreenCanvas.height = img.height;
        const ctx = offscreenCanvas.getContext("2d");
        if (ctx) {
        ctx.drawImage(img, 0, 0, img.width, img.height);
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const primaryColors = extractPrimaryColors(imageData);
        // Darken colors that are too bright for readability
        const readableColors = ensureReadableColors(primaryColors, 180, 0.4);
        recordDiagnostic("palette-extracted", { colors: readableColors });
        if (JSON.stringify(readableColors) !== JSON.stringify(gradientColorsRef.current)) {
          previousGradientColorsRef.current = gradientColorsRef.current;
          gradientColorsRef.current = readableColors;
          setGradientColors(readableColors);
          transitionProgressRef.current = 0;
        }
      }
      } catch (error) {
        recordDiagnostic("palette-extraction-error", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    };
    img.onerror = () => {
      recordDiagnostic("album-load-error", { url: coverUrl });
    };
  }, [song.album_cover]);

  // Load artist icon
  useEffect(() => {
    const iconUrl = song.artist_icon || song.album_cover;
    if (!iconUrl || previousArtistIconUrlRef.current === iconUrl) return;
    previousArtistIconUrlRef.current = iconUrl;

    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.src = iconUrl;
    img.onload = () => {
      artistIconRef.current = img;
    };
  }, [song.artist_icon, song.album_cover]);

  return {
    gradientColors,
    gradientColorsRef,
    previousGradientColorsRef,
    transitionProgressRef,
    albumImageRef,
    artistIconRef,
    songBassBaselineRef,
  };
}

