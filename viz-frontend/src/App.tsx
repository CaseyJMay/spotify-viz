import React, { useEffect, useRef, useState } from "react";
import { Config } from "./types";
import {
  useSpotifyData,
  useAudioCapture,
  useMenuVisibility,
  usePlaybackControls,
  useRippleDetection,
  useImageLoading,
  useGenreSettings,
  useScreenMetadata,
  useFunModeLab,
} from "./hooks";
import { PlaybackControls, ConfigMenu, AudioCapturePrompt, FunMode, FunModeLab } from "./components";
import { drawVisualizer } from "./canvas";
import { DEFAULT_VISUALIZER } from "./visualizers";
import { DEFAULT_BACKGROUND } from "./backgrounds";
import { recordDiagnostic } from "./diagnostics";

const App: React.FC = () => {
  const funLabEnabled = new URLSearchParams(window.location.search).get("__funLab") === "1";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [config, setConfig] = useState<Config>({
    ripples: false,
    bassThump: false,
    visualizer: DEFAULT_VISUALIZER, // Defaults to fluidShapes
    background: DEFAULT_BACKGROUND,
  });
  const [funModeEnabled, setFunModeEnabled] = useState(
    () => localStorage.getItem("vizjam-fun-mode") === "true"
  );

  // Custom hooks
  const spotifyData = useSpotifyData();
  const {
    bands,
    status: captureStatus,
    error: captureError,
    captureStream,
    subscribePcm,
    start: startCapture,
  } = useAudioCapture(funLabEnabled);
  const screenMetadata = useScreenMetadata(captureStream);
  const song = screenMetadata.available ? screenMetadata.song : spotifyData.song;
  const funLab = useFunModeLab(funLabEnabled, captureStream, song, subscribePcm);
  const isPlaying = spotifyData.isPlaying;
  const metadataAvailable = screenMetadata.available || spotifyData.available;
  const { menuVisible, menuExpanded, setMenuExpanded } = useMenuVisibility();
  const { handlePlayPause, handleNext, handleBack } = usePlaybackControls();
  const { ripplesRef, lastRippleTriggerRef } = useRippleDetection(bands, config);
  const {
    gradientColorsRef,
    previousGradientColorsRef,
    transitionProgressRef,
    albumImageRef,
  } = useImageLoading(song);

  // Genre-based settings (auto-apply enabled by default)
  const { recordOverride } = useGenreSettings({
    song,
    config,
    onConfigChange: (updates) => setConfig((prev) => ({ ...prev, ...updates })),
    autoApply: true,
  });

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
      if (frameDelta > 250 && !document.hidden && now - lastStallLoggedAt > 5000) {
        recordDiagnostic("frame-stall", { milliseconds: Math.round(frameDelta) });
        lastStallLoggedAt = now;
      }

      const current = renderStateRef.current;
      try {
        drawVisualizer({
          ctx,
          canvas,
          bands: current.bands,
          song: current.song,
          config: current.config,
          gradientColors: gradientColorsRef.current,
          previousGradientColors: previousGradientColorsRef.current,
          transitionProgress: transitionProgressRef.current,
          albumImage: albumImageRef.current,
          ripples: ripplesRef.current,
          lastRippleTrigger: lastRippleTriggerRef.current,
          menuVisible: current.menuVisible,
          showSongInfo: current.metadataAvailable,
        });
      } catch (error) {
        recordDiagnostic("render-error", {
          message: error instanceof Error ? error.message : String(error),
          background: current.config.background,
          visualizer: current.config.visualizer,
        });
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

      animationFrameId = requestAnimationFrame(animFrame);
    };

    const handleVisibilityChange = () => {
      recordDiagnostic("visibility-change", { state: document.visibilityState });
      if (document.hidden) {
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
      if (!document.hidden && lastFrameAt > 0 && now - lastFrameAt > 1000) {
        recordDiagnostic("animation-watchdog-stall", {
          millisecondsSinceFrame: Math.round(now - lastFrameAt),
        });
      }
    }, 5000);

    window.addEventListener("resize", resizeCanvas);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    resizeCanvas();
    recordDiagnostic("animation-start");
    animationFrameId = requestAnimationFrame(animFrame);

    return () => {
      running = false;
      window.removeEventListener("resize", resizeCanvas);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      cancelAnimationFrame(animationFrameId);
      window.clearInterval(watchdogId);
      recordDiagnostic("animation-stop");
    };
  }, [
    albumImageRef,
    gradientColorsRef,
    lastRippleTriggerRef,
    previousGradientColorsRef,
    ripplesRef,
    transitionProgressRef,
  ]);

  return (
    <>
      <AudioCapturePrompt
        status={captureStatus}
        error={captureError}
        presentationReady={screenMetadata.status === "ready"}
        onStart={startCapture}
      />
      <ConfigMenu
        visible={menuVisible}
        expanded={menuExpanded}
        config={config}
        onToggleExpanded={() => setMenuExpanded((prev) => !prev)}
        onConfigChange={(updates) => {
          recordOverride(updates); // Record user override
          setConfig((prev) => ({ ...prev, ...updates }));
        }}
      />
      {spotifyData.available && !screenMetadata.available && (
        <PlaybackControls
          isPlaying={isPlaying}
          onPlayPause={() => handlePlayPause(isPlaying)}
          onNext={handleNext}
          onBack={handleBack}
          visible={menuVisible}
        />
      )}
      <canvas ref={canvasRef} style={{ display: "block" }} />
      <FunMode
        bands={bands}
        enabled={funModeEnabled}
        onObservation={funLabEnabled ? funLab.observe : undefined}
        onToggle={() => {
          setFunModeEnabled((current) => {
            const next = !current;
            localStorage.setItem("vizjam-fun-mode", String(next));
            recordDiagnostic("fun-mode-toggle", { enabled: next });
            return next;
          });
        }}
      />
      {funLabEnabled && (
        <FunModeLab
          lab={funLab}
          captureStatus={captureStatus}
          funModeEnabled={funModeEnabled}
          onEnableFunMode={() => {
            setFunModeEnabled(true);
            localStorage.setItem("vizjam-fun-mode", "true");
            recordDiagnostic("fun-mode-toggle", { enabled: true, source: "lab" });
          }}
        />
      )}
    </>
  );
};

export default App;
