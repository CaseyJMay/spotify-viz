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
import { DEFAULT_BACKGROUND, BACKGROUNDS, RETIRED_BACKGROUNDS } from "./backgrounds";
import { recordDiagnostic } from "./diagnostics";
import { onVisibilityChange, windowHidden } from "./native/visibility";
import { IS_SCENE } from "./screen/mode";
import { IS_SCREEN, pumpRemoteMusic, useRemote, useRemoteAudio, useRemoteTrack } from "./screen/remote";
import { ScreenHint } from "./components/ScreenHint";
import { ATMOSPHERE_LABELS } from "./components/labels";

// On another screen (a TV), the analysis and the song come from the computer
// over the network instead of from this device. Fixed for the page's lifetime,
// so the hooks below are always the same ones.
const useAudioSource = (IS_SCREEN ? useRemoteAudio : useAudioCapture) as typeof useAudioCapture;
const useTrackSource = (IS_SCREEN ? useRemoteTrack : useNativeTrack) as typeof useNativeTrack;

const CONFIG_KEY = "vizjam-config";

// Restore the last visualizer/background/effects, ignoring anything stale
// (e.g. a visualizer that has since been removed).
function loadConfig(): Config {
  try {
    return sanitizeConfig(JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}"));
  } catch {
    return sanitizeConfig({});
  }
}

function sanitizeConfig(saved: Partial<Config>): Config {
  const defaults: Config = {
    ripples: false,
    bassThump: false,
    vinyl: true,
    colorWave: "off",
    visualizer: DEFAULT_VISUALIZER,
    background: DEFAULT_BACKGROUND,
  };
  return {
      ripples: typeof saved.ripples === "boolean" ? saved.ripples : defaults.ripples,
      bassThump: typeof saved.bassThump === "boolean" ? saved.bassThump : defaults.bassThump,
      vinyl: typeof saved.vinyl === "boolean" ? saved.vinyl : defaults.vinyl,
      colorWave: saved.colorWave === "restore" || saved.colorWave === "prism" ? saved.colorWave : defaults.colorWave,
      visualizer:
        saved.visualizer && saved.visualizer in VISUALIZERS ? saved.visualizer : defaults.visualizer,
      background: (() => {
        const id = saved.background && (RETIRED_BACKGROUNDS[saved.background] ?? saved.background);
        return id && id in BACKGROUNDS ? id : defaults.background;
      })(),
  };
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
  const native = useTrackSource();
  // The desktop app itself (not a TV watching it).
  const desktop = native.available && !IS_SCREEN;
  const remote = IS_SCREEN ? useRemote() : null;
  const {
    bands,
    status: captureStatus,
    error: captureError,
    captureStream,
    subscribePcm,
    start: startCapture,
  } = useAudioSource(funLabEnabled);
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
  const { menuVisible } = useMenuVisibility(settingsOpen || (desktop && !native.isPlaying));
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

  // Another screen shows the look chosen on the computer; the computer sends it.
  useEffect(() => {
    getBridge()?.screen?.setLook({ config, funMode: funModeEnabled });
  }, [config, funModeEnabled]);
  const remoteLook = remote?.look ?? null;
  useEffect(() => {
    if (!remoteLook) return;
    setConfig(sanitizeConfig(remoteLook.config as Partial<Config>));
    setFunModeEnabled(Boolean(remoteLook.funMode));
  }, [remoteLook]);

  const visualIds = Object.keys(VISUALIZERS);
  const nextVisual = () =>
    setConfig((prev) => {
      const index = visualIds.indexOf(prev.visualizer);
      return { ...prev, visualizer: visualIds[(index + 1) % visualIds.length] };
    });
  const nextVisualRef = useRef(nextVisual);
  nextVisualRef.current = nextVisual;
  // On a TV the remote's arrows step through the looks: left and right the
  // visual style, up and down the atmosphere. The name shows briefly.
  const [lookToast, setLookToast] = useState<{ key: string; name: string } | null>(null);
  const stepLook = (kind: "visualizer" | "background", step: number) =>
    setConfig((prev) => {
      const ids = Object.keys(kind === "visualizer" ? VISUALIZERS : BACKGROUNDS);
      const next = ids[(ids.indexOf(prev[kind]) + step + ids.length) % ids.length];
      const name =
        kind === "visualizer"
          ? visualName(next, VISUALIZERS[next]?.name ?? "")
          : ATMOSPHERE_LABELS[next] ?? BACKGROUNDS[next]?.name ?? "";
      setLookToast({ key: `${kind}:${next}:${Date.now()}`, name });
      return { ...prev, [kind]: next };
    });
  const stepLookRef = useRef(stepLook);
  stepLookRef.current = stepLook;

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
      if (IS_SCREEN) {
        const step: Record<string, ["visualizer" | "background", number]> = {
          ArrowRight: ["visualizer", 1],
          ArrowLeft: ["visualizer", -1],
          ArrowUp: ["background", -1],
          ArrowDown: ["background", 1],
        };
        if (step[event.key]) {
          event.preventDefault();
          stepLookRef.current(...step[event.key]);
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          if (document.fullscreenElement) void document.exitFullscreen?.();
          else void document.documentElement.requestFullscreen?.().catch(() => {});
          return;
        }
      }
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => {});
      } else if (event.key === "v" || event.key === "V") {
        event.preventDefault();
        nextVisualRef.current();
      } else if (event.key === " " && desktop) {
        event.preventDefault();
        playPauseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktop]);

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

    // A TV's browser can be much slower than a computer. There, the scene is
    // drawn at a lower resolution (and stretched) whenever it can't keep up.
    //
    // The picture sent to a TV as video is capped at the 60 frames a second a TV
    // shows, and steps down from 900 lines to 720 if the graphics chip is too
    // busy. Meanwhile this window, which nobody's watching closely, draws fewer
    // pixels to leave it room.
    let quality = IS_SCENE ? 0.8334 : 1;
    let lastSceneAt = 0;
    const stopWatchingCast = getBridge()?.screen?.onStatus((status) => {
      quality = status.playing ? 0.6 : 1;
      resizeCanvas();
    });
    let slowFrames = 0;
    let countedFrames = 0;
    let windowStart = 0;
    let steadyWindows = 0;
    const resizeCanvas = () => {
      const width = Math.round(window.innerWidth * quality);
      const height = Math.round(window.innerHeight * quality);
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      recordDiagnostic("canvas-resize", { width, height, devicePixelRatio: window.devicePixelRatio });
    };

    const animFrame = (now: number) => {
      if (!running) return;
      if (IS_SCENE) {
        if (now - lastSceneAt < 14.5) {
          animationFrameId = requestAnimationFrame(animFrame);
          return;
        }
        // Keep to an even beat of 60 on displays that refresh faster.
        lastSceneAt = now - lastSceneAt > 40 ? now : Math.max(lastSceneAt + 1000 / 60, now - 4);
      }
      const frameDelta = lastFrameAt > 0 ? now - lastFrameAt : 0;
      lastFrameAt = now;
      if (frameDelta > 250 && !windowHidden() && now - lastStallLoggedAt > 5000) {
        recordDiagnostic("frame-stall", { milliseconds: Math.round(frameDelta) });
        lastStallLoggedAt = now;
      }

      if (IS_SCREEN) {
        pumpRemoteMusic(now);
        // Every 3 seconds: if most frames were slow (under ~40 fps), drop the
        // resolution a step; after 15 smooth seconds, raise it again.
        if (frameDelta > 0 && frameDelta < 250) {
          countedFrames += 1;
          if (frameDelta > 26) slowFrames += 1;
        }
        if (!windowStart) windowStart = now;
        if (now - windowStart >= 3000) {
          const slowShare = countedFrames ? slowFrames / countedFrames : 0;
          if (IS_SCENE) {
            if (countedFrames / (now - windowStart) < 0.05 && quality > 0.67) {
              quality = Math.max(0.6667, quality - 0.0834);
              resizeCanvas();
            }
          } else if (countedFrames > 30 && slowShare > 0.5 && quality > 0.5) {
            quality = Math.max(0.5, quality - 0.15);
            steadyWindows = 0;
            resizeCanvas();
            recordDiagnostic("screen-quality", { quality });
          } else if (slowShare < 0.05) {
            steadyWindows += 1;
            if (steadyWindows >= 5 && quality < 1) {
              quality = Math.min(1, quality + 0.15);
              steadyWindows = 0;
              resizeCanvas();
              recordDiagnostic("screen-quality", { quality });
            }
          } else {
            steadyWindows = 0;
          }
          windowStart = now;
          slowFrames = countedFrames = 0;
        }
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
          pixelScale: quality,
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
      stopWatchingCast?.();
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
      {!IS_SCREEN && (
        <AudioCapturePrompt
          status={captureStatus}
          error={captureError}
          presentationReady={native.available || screenMetadata.status === "ready"}
          onStart={startCapture}
          desktop={native.available}
        />
      )}
      <NowPlaying
        song={song}
        showTrack={metadataAvailable}
        sourceLabel="Spotify"
        transport={
          IS_SCREEN
            ? null
            : native.available || (spotifyData.available && !screenMetadata.available)
            ? {
                isPlaying,
                onPlayPause: () => handlePlayPause(isPlaying),
                onNext: handleNext,
                onBack: handleBack,
              }
            : null
        }
        chromeVisible={IS_SCREEN ? false : menuVisible}
        desktop={desktop}
        empty={
          remote
            ? remote.connected
              ? { state: "Connected", source: remote.computer || "Your computer", text: "Play something in Spotify to see it here." }
              : {
                  state: remote.everConnected ? "Reconnecting" : "Connecting",
                  source: "VizJam",
                  text: "Looking for VizJam on your computer.",
                }
            : undefined
        }
        visualName={
          lookToast?.name ?? visualName(config.visualizer, VISUALIZERS[config.visualizer]?.name ?? "")
        }
        visualKey={lookToast?.key ?? config.visualizer}
        onNextVisual={nextVisual}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {!IS_SCREEN && <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={config}
        onConfigChange={(updates) => {
          recordOverride(updates); // Record user override
          setConfig((prev) => ({ ...prev, ...updates }));
        }}
        funMode={funModeEnabled}
        onToggleFunMode={toggleFunMode}
      />}
      {/* Always fills the window; on a slow TV it holds fewer pixels, stretched. */}
      <canvas
        ref={canvasRef}
        className="viz-canvas"
        style={{ display: "block", position: "fixed", left: 0, top: 0, width: "100vw", height: "100vh" }}
      />
      <canvas ref={recordRef} className="viz-record" aria-hidden="true" />
      <ColorWave mode={config.colorWave} getColors={() => gradientColorsRef.current} />
      {desktop && <div className="desktop-drag-region" aria-hidden="true" />}
      {IS_SCREEN && <ScreenHint connected={Boolean(remote?.connected)} />}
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
