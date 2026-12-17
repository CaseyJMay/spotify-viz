import React, { useEffect, useRef, useState } from "react";
import { Config, Ripple } from "./types";
import { getMusic, musicNewSong, musicSeek } from "./audio/live";
import { RIPPLE_LIFETIME, RIPPLE_MAX } from "./constants";
import {
  useSpotifyData,
  useAudioCapture,
  useMenuVisibility,
  usePlaybackControls,
  useImageLoading,
  useGenreSettings,
  useScreenMetadata,
  useFunModeLab,
  useNativeTrack,
} from "./hooks";
import { AudioCapturePrompt, ColorWave, FunMode, FunModeLab, NowPlaying, SettingsSheet } from "./components";
import { luminous, visualName } from "./components/labels";
import { getBridge } from "./native/bridge";
import { drawVisualizer } from "./canvas";
import { hideRecord, renderRecord } from "./canvas/vinyl";
import { DEFAULT_VISUALIZER, VISUALIZERS } from "./visualizers";
import { DEFAULT_BACKGROUND, BACKGROUNDS } from "./backgrounds";
import { recordDiagnostic } from "./diagnostics";
import { onVisibilityChange, windowHidden } from "./native/visibility";

const CONFIG_KEY = "vizjam-config";

// Restore the last visualizer/background/effects, ignoring anything stale
// (e.g. a visualizer that has since been removed).
function loadConfig(): Config {
  const defaults: Config = {
    ripples: false,
    bassThump: false,
    vinyl: true,
    colorWave: "off",
    visualizer: DEFAULT_VISUALIZER,
    background: DEFAULT_BACKGROUND,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}") as Partial<Config>;
    return {
      ripples: typeof saved.ripples === "boolean" ? saved.ripples : defaults.ripples,
      bassThump: typeof saved.bassThump === "boolean" ? saved.bassThump : defaults.bassThump,
      vinyl: typeof saved.vinyl === "boolean" ? saved.vinyl : defaults.vinyl,
      colorWave: saved.colorWave === "restore" || saved.colorWave === "prism" ? saved.colorWave : defaults.colorWave,
      visualizer:
        saved.visualizer && saved.visualizer in VISUALIZERS ? saved.visualizer : defaults.visualizer,
      background:
        saved.background && saved.background in BACKGROUNDS ? saved.background : defaults.background,
    };
  } catch {
    return defaults;
  }
}

const App: React.FC = () => {
  // Training Fun Mode: ?train (or the old ?__funLab=1), or the Mac app's
  // Fun Mode › Train Fun Mode… menu item.
  const searchParams = new URLSearchParams(window.location.search);
  const funLabEnabled = searchParams.has("train") || searchParams.get("__funLab") === "1";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const recordRef = useRef<HTMLCanvasElement>(null);
  const [config, setConfig] = useState<Config>(loadConfig);
  useEffect(() => {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch {
      /* storage full or blocked: settings just won't persist */
    }
  }, [config]);
  const [funModeEnabled, setFunModeEnabled] = useState(
    // Training needs Fun Mode on; it doesn't change the saved setting.
    () => funLabEnabled || localStorage.getItem("vizjam-fun-mode") === "true"
  );

  // Custom hooks
  const spotifyData = useSpotifyData();
  // Desktop app: exact track info + controls straight from Spotify.
  const native = useNativeTrack();
  const {
    bands,
    status: captureStatus,
    error: captureError,
    captureStream,
    subscribePcm,
    start: startCapture,
  } = useAudioCapture(funLabEnabled);
  // Reading the screen is only needed in the browser version.
  const screenMetadata = useScreenMetadata(native.available ? null : captureStream);
  const song = native.available
    ? native.song
    : screenMetadata.available
      ? screenMetadata.song
      : spotifyData.song;
  const funLab = useFunModeLab(funLabEnabled, captureStream, song, subscribePcm);
  // A new track, or the same one restarted (back to the start, repeat-one):
  // the engine finds the tempo from scratch and Fun Mode starts over. A jump
  // within the track (scrubbing) keeps the tempo but clears Fun Mode's
  // cooldown, so the drop jumped to can still fire.
  const songIdentity = song.id || `${song.title}|${song.artists}`;
  const playbackRef = useRef<{ id: string; position?: number; at: number; playing: boolean } | null>(null);
  useEffect(() => {
    const now = performance.now();
    const last = playbackRef.current;
    playbackRef.current = { id: songIdentity, position: song.position, at: now, playing: song.is_playing };
    if (!last || last.id !== songIdentity) {
      musicNewSong();
      return;
    }
    if (song.position === undefined || last.position === undefined) return;
    const expected = last.position + (last.playing ? (now - last.at) / 1000 : 0);
    if (song.position < 3 && last.position > 8) musicNewSong();
    else if (Math.abs(song.position - expected) > 4) musicSeek();
  }, [song, songIdentity]);
  const isPlaying = native.available ? native.isPlaying : spotifyData.isPlaying;
  // In the desktop app the track card shows only while Spotify is open; with
  // other audio sources it's a pure visualizer.
  const metadataAvailable = native.available
    ? native.spotifyRunning
    : screenMetadata.available || spotifyData.available;
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Chrome stays up while settings are open or the desktop player is paused.
  const { menuVisible } = useMenuVisibility(settingsOpen || (native.available && !native.isPlaying));
  const legacyControls = usePlaybackControls();
  const handlePlayPause = (playing: boolean) =>
    native.available ? native.control("playpause") : legacyControls.handlePlayPause(playing);
  const handleNext = () =>
    native.available ? native.control("next") : legacyControls.handleNext();
  const handleBack = () =>
    native.available ? native.control("previous") : legacyControls.handleBack();
  // Light rings leave the artwork on each bass pulse (see the draw loop).
  const ripplesRef = useRef<Ripple[]>([]);
  const {
    gradientColors,
    gradientColorsRef,
    previousGradientColorsRef,
    transitionProgressRef,
    albumImageRef,
  } = useImageLoading(song);

  // Genre-based settings need genres, which only the legacy Spotify API
  // backend provides. Elsewhere they'd just reset saved choices each song.
  const { recordOverride } = useGenreSettings({
    song,
    config,
    onConfigChange: (updates) => setConfig((prev) => ({ ...prev, ...updates })),
    autoApply: spotifyData.available,
  });

  // Accents follow the album art: a light, glowing take on its two main colours.
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--ag-accent", luminous(gradientColors[0], "#ffd9e8"));
    root.setProperty("--ag-accent-2", luminous(gradientColors[gradientColors.length - 1], "#8e9bff"));
  }, [gradientColors]);

  const visualIds = Object.keys(VISUALIZERS);
  const nextVisual = () =>
    setConfig((prev) => {
      const index = visualIds.indexOf(prev.visualizer);
      return { ...prev, visualizer: visualIds[(index + 1) % visualIds.length] };
    });
  const nextVisualRef = useRef(nextVisual);
  nextVisualRef.current = nextVisual;

  // The desktop app menu (⌘,) opens settings.
  useEffect(() => {
    const bridge = getBridge();
    if (!bridge?.onCommand) return;
    return bridge.onCommand((command) => {
      if (command === "open-settings") setSettingsOpen(true);
    });
  }, []);

  const toggleFunMode = () => {
    setFunModeEnabled((current) => {
      const next = !current;
      localStorage.setItem("vizjam-fun-mode", String(next));
      recordDiagnostic("fun-mode-toggle", { enabled: next });
      return next;
    });
  };

  // Keyboard: F full screen, V next visual style, Space plays/pauses in the desktop app.
  const playPauseRef = useRef(() => {});
  playPauseRef.current = () => handlePlayPause(isPlaying);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName)) return;
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => {});
      } else if (event.key === "v" || event.key === "V") {
        event.preventDefault();
        nextVisualRef.current();
      } else if (event.key === " " && native.available) {
        event.preventDefault();
        playPauseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [native.available]);

  const lastBandsRef = useRef(bands);
  const bandsUpdatedAtRef = useRef(performance.now());
  if (lastBandsRef.current !== bands) {
    lastBandsRef.current = bands;
    bandsUpdatedAtRef.current = performance.now();
  }

  // The animation loop is intentionally stable. React audio updates refresh
  // this ref instead of tearing down the loop or resizing the canvas.
  const renderStateRef = useRef({
    bands,
    song,
    config,
    menuVisible,
    metadataAvailable,
    captureStatus,
    captureAudioTrackState: captureStream?.getAudioTracks()[0]?.readyState ?? "none",
    metadataStatus: screenMetadata.status,
  });
  renderStateRef.current = {
    bands,
    song,
    config,
    menuVisible,
    metadataAvailable,
    captureStatus,
    captureAudioTrackState: captureStream?.getAudioTracks()[0]?.readyState ?? "none",
    metadataStatus: screenMetadata.status,
  };

  // Canvas drawing effect: mount once and read changing values through refs.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      recordDiagnostic("canvas-context-unavailable");
      return;
    }

    recordDiagnostic("canvas-context-created", {
      attributes: ctx.getContextAttributes?.() ?? null,
    });

    let animationFrameId = 0;
    let lastFrameAt = 0;
    let heartbeatAt = performance.now();
    let framesSinceHeartbeat = 0;
    let running = true;
    let lastStallLoggedAt = 0;

    const resizeCanvas = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      recordDiagnostic("canvas-resize", { width, height, devicePixelRatio: window.devicePixelRatio });
    };

    const animFrame = (now: number) => {
      if (!running) return;
      const frameDelta = lastFrameAt > 0 ? now - lastFrameAt : 0;
      lastFrameAt = now;
      if (frameDelta > 250 && !windowHidden() && now - lastStallLoggedAt > 5000) {
        recordDiagnostic("frame-stall", { milliseconds: Math.round(frameDelta) });
        lastStallLoggedAt = now;
      }

      const current = renderStateRef.current;
      const music = getMusic();
      // Rings of light leave the artwork on the beat (see MusicState.ring).
      if (music.ring.fired && current.config.ripples) {
        ripplesRef.current.push({ startTime: now, level: music.ring.level, downbeat: music.ring.downbeat });
      }
      if (ripplesRef.current.length > 0) {
        ripplesRef.current = ripplesRef.current
          .filter((ripple) => now - ripple.startTime <= RIPPLE_LIFETIME)
          .slice(-RIPPLE_MAX);
      }
      try {
        drawVisualizer({
          ctx,
          canvas,
          music,
          song: current.song,
          config: current.config,
          gradientColors: gradientColorsRef.current,
          previousGradientColors: previousGradientColorsRef.current,
          transitionProgress: transitionProgressRef.current,
          albumImage: albumImageRef.current,
          ripples: ripplesRef.current,
          menuVisible: current.menuVisible,
        });
      } catch (error) {
        recordDiagnostic("render-error", {
          message: error instanceof Error ? error.message : String(error),
          background: current.config.background,
          visualizer: current.config.visualizer,
        });
      }

      // The record sits on its own full-resolution layer over the scene.
      try {
        if (current.config.vinyl) {
          renderRecord(recordRef.current!, {
            music,
            song: current.song,
            albumImage: albumImageRef.current,
            accent: luminous(gradientColorsRef.current[0], "rgb(214, 205, 255)"),
            bassThump: current.config.bassThump,
          });
        } else {
          hideRecord(recordRef.current);
        }
      } catch (error) {
        recordDiagnostic("render-error", { message: error instanceof Error ? error.message : String(error), layer: "record" });
      }

      if (transitionProgressRef.current < 1) {
        transitionProgressRef.current = Math.min(1, transitionProgressRef.current + 0.01);
      }

      framesSinceHeartbeat += 1;
      if (now - heartbeatAt >= 10000) {
        const elapsed = now - heartbeatAt;
        const values = Object.values(current.bands);
        const audioLevel = values.length > 0
          ? values.reduce((sum, value) => sum + value, 0) / values.length
          : 0;
        const memory = (performance as Performance & {
          memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        }).memory;
        recordDiagnostic("heartbeat", {
          fps: Math.round((framesSinceHeartbeat * 1000) / elapsed),
          audioLevel: Math.round(audioLevel * 10) / 10,
          millisecondsSinceAudioUpdate: Math.round(now - bandsUpdatedAtRef.current),
          albumLoaded: Boolean(albumImageRef.current),
          captureStatus: current.captureStatus,
          captureAudioTrackState: current.captureAudioTrackState,
          metadataStatus: current.metadataStatus,
          canvas: `${canvas.width}x${canvas.height}`,
          background: current.config.background,
          visualizer: current.config.visualizer,
          ...(memory
            ? {
                heapMb: Math.round(memory.usedJSHeapSize / 1048576),
                heapLimitMb: Math.round(memory.jsHeapSizeLimit / 1048576),
              }
            : {}),
        });
        heartbeatAt = now;
        framesSinceHeartbeat = 0;
      }

      if (!windowHidden()) animationFrameId = requestAnimationFrame(animFrame);
    };

    // Nobody can see a hidden window (closed to the menu bar, minimised), so
    // stop drawing until it's shown again.
    const handleVisibilityChange = () => {
      const hidden = windowHidden();
      recordDiagnostic("visibility-change", { state: hidden ? "hidden" : "visible" });
      if (hidden) {
        cancelAnimationFrame(animationFrameId);
      } else {
        lastFrameAt = 0;
        heartbeatAt = performance.now();
        framesSinceHeartbeat = 0;
        cancelAnimationFrame(animationFrameId);
        animationFrameId = requestAnimationFrame(animFrame);
      }
    };

    const watchdogId = window.setInterval(() => {
      const now = performance.now();
      if (!windowHidden() && lastFrameAt > 0 && now - lastFrameAt > 1000) {
        recordDiagnostic("animation-watchdog-stall", {
          millisecondsSinceFrame: Math.round(now - lastFrameAt),
        });
      }
    }, 5000);

    window.addEventListener("resize", resizeCanvas);
    const stopWatchingVisibility = onVisibilityChange(handleVisibilityChange);
    resizeCanvas();
    recordDiagnostic("animation-start");
    if (!windowHidden()) animationFrameId = requestAnimationFrame(animFrame);

    return () => {
      running = false;
      window.removeEventListener("resize", resizeCanvas);
      stopWatchingVisibility();
      cancelAnimationFrame(animationFrameId);
      window.clearInterval(watchdogId);
      recordDiagnostic("animation-stop");
    };
  }, [
    albumImageRef,
    gradientColorsRef,
    previousGradientColorsRef,
    ripplesRef,
    transitionProgressRef,
  ]);

  return (
    <>
      <AudioCapturePrompt
        status={captureStatus}
        error={captureError}
        presentationReady={native.available || screenMetadata.status === "ready"}
        onStart={startCapture}
        desktop={native.available}
      />
      <NowPlaying
        song={song}
        showTrack={metadataAvailable}
        sourceLabel="Spotify"
        transport={
          native.available || (spotifyData.available && !screenMetadata.available)
            ? {
                isPlaying,
                onPlayPause: () => handlePlayPause(isPlaying),
                onNext: handleNext,
                onBack: handleBack,
              }
            : null
        }
        chromeVisible={menuVisible}
        desktop={native.available}
        visualName={visualName(config.visualizer, VISUALIZERS[config.visualizer]?.name ?? "")}
        visualKey={config.visualizer}
        onNextVisual={nextVisual}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={config}
        onConfigChange={(updates) => {
          recordOverride(updates); // Record user override
          setConfig((prev) => ({ ...prev, ...updates }));
        }}
        funMode={funModeEnabled}
        onToggleFunMode={toggleFunMode}
      />
      <canvas ref={canvasRef} className="viz-canvas" style={{ display: "block" }} />
      <canvas ref={recordRef} className="viz-record" aria-hidden="true" />
      <ColorWave mode={config.colorWave} getColors={() => gradientColorsRef.current} />
      {native.available && <div className="desktop-drag-region" aria-hidden="true" />}
      <FunMode
        enabled={funModeEnabled}
        onObservation={funLabEnabled ? funLab.observe : undefined}
      />
      {funLabEnabled && (
        <FunModeLab lab={funLab} captureStatus={captureStatus} />
      )}
    </>
  );
};

export default App;
