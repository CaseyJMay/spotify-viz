import { useCallback, useEffect, useRef, useState } from "react";
import { Bands } from "../types";
import { computeBands, BUCKET_COUNT } from "../audio/buckets";
import { PcmSpectrum, catchUpTimes } from "../audio/offline";
import { feedMusic, resetMusic } from "../audio/live";
import { recordDiagnostic } from "../diagnostics";
import { desktopPlatform, getBridge, isDesktopApp } from "../native/bridge";
import { openLinuxSystemAudio } from "../native/linuxAudio";
import { setCastSound } from "../native/cast";
import { companionShowing, onVisibilityChange, windowHidden } from "../native/visibility";

export type CaptureStatus =
  | "idle"
  | "requesting"
  | "capturing"
  | "error"
  | "unsupported";

export interface PcmCaptureChunk {
  samples: Float32Array;
  sampleRate: number;
  endedAt: number;
}

export type PcmCaptureListener = (chunk: PcmCaptureChunk) => void;

const FFT_SIZE = 2048;
// Raw audio kept for analysing the moments between slow frames (about 0.35 s).
const CATCH_UP_SIZE = 16384;
// Lower smoothing keeps the snappy response of the original raw-FFT pipeline.
// The music engine does its own smoothing; detection needs the raw spectrum.
const SMOOTHING_TIME_CONSTANT = 0;
// Throttle React state updates so the detection hooks/draw effect don't
// re-render 60x/sec; ~60ms keeps the old WebSocket cadence while removing the
// network hop and server-side throttle.
const UPDATE_INTERVAL_MS = 250;

function isSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === "function"
  );
}

/**
 * Captures audio from a shared tab/window via getDisplayMedia and turns it into
 * the 25 visualizer bands using a Web Audio AnalyserNode. Replaces the old
 * Python/PortAudio loopback pipeline. Requires a user gesture to start.
 *
 * In the desktop app the same getDisplayMedia call is answered by Electron
 * with the computer's own audio (no picker), so capture starts by itself and
 * the unused screen video is stopped right away.
 */
export function useAudioCapture(capturePcm = false) {
  const [bands, setBands] = useState<Bands>({});
  const [status, setStatus] = useState<CaptureStatus>(
    isSupported() ? "idle" : "unsupported"
  );
  const [error, setError] = useState<string | null>(null);
  const [captureStream, setCaptureStream] = useState<MediaStream | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const pcmProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmMuteRef = useRef<GainNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmListenersRef = useRef(new Set<PcmCaptureListener>());
  const dataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number>(0);
  const visibilityRef = useRef<(() => void) | null>(null);
  const lastUpdateRef = useRef<number>(0);
  // State updates are not synchronous, so guard the native picker with a ref
  // as well. This prevents rapid clicks from opening several share dialogs.
  const startPendingRef = useRef(false);

  const subscribePcm = useCallback((listener: PcmCaptureListener) => {
    pcmListenersRef.current.add(listener);
    return () => {
      pcmListenersRef.current.delete(listener);
    };
  }, []);

  const stop = useCallback(() => {
    recordDiagnostic("capture-stop");
    cancelAnimationFrame(rafRef.current);
    window.clearTimeout(timerRef.current);
    if (visibilityRef.current) {
      visibilityRef.current();
      visibilityRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCaptureStream(null);
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    sourceRef.current = null;
    if (pcmProcessorRef.current) pcmProcessorRef.current.onaudioprocess = null;
    pcmProcessorRef.current = null;
    pcmMuteRef.current = null;
    dataRef.current = null;
    setBands({});
    setStatus(isSupported() ? "idle" : "unsupported");
  }, []);

  const start = useCallback(async () => {
    if (startPendingRef.current) return;
    if (!isSupported()) {
      setStatus("unsupported");
      return;
    }
    startPendingRef.current = true;
    recordDiagnostic("capture-request");
    setStatus("requesting");
    setError(null);
    try {
      const desktop = isDesktopApp();
      const linux = desktopPlatform() === "linux";
      // Linux app: loopback of the current output (see native/linuxAudio).
      // Everywhere else: video:true is required for Chrome to surface the
      // audio-sharing option; we drop the video track immediately.
      const stream = linux
        ? await openLinuxSystemAudio()
        : await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: { systemAudio: "include" } as MediaTrackConstraints,
          });

      // The desktop app reads track info from Spotify, so the screen video is
      // never needed there. Stop it so macOS isn't recording the display.
      const debug = getBridge()?.debug ?? [];
      if (desktop && !debug.includes("keep-video")) stream.getVideoTracks().forEach((t) => t.stop());

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        recordDiagnostic("capture-no-audio-track");
        setError(
          desktop
            ? desktopPlatform() === "mac"
              ? "VizJam couldn't hear your Mac's audio. Check its permission in System Settings › Privacy & Security."
              : "VizJam couldn't hear your computer's audio."
            : 'No audio was shared. Re-share and make sure "Share tab audio" is checked.'
        );
        setStatus("error");
        return;
      }
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(
        new MediaStream(audioTracks)
      );
      sourceRef.current = source;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
      source.connect(analyser);
      // A second tap that only keeps the recent raw audio, for catching up
      // after slow frames (see catchUpTimes).
      const catchUp = audioCtx.createAnalyser();
      catchUp.fftSize = CATCH_UP_SIZE;
      source.connect(catchUp);
      const catchUpPcm = new Float32Array(CATCH_UP_SIZE);
      const catchUpSpectrum = new PcmSpectrum(FFT_SIZE);
      const catchUpSpanMs = ((CATCH_UP_SIZE - FFT_SIZE) / audioCtx.sampleRate) * 1000 - 5;
      let lastFedAt = 0;
      if (capturePcm) {
        const pcmProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
        const pcmMute = audioCtx.createGain();
        pcmMute.gain.value = 0;
        source.connect(pcmProcessor);
        pcmProcessor.connect(pcmMute);
        pcmMute.connect(audioCtx.destination);
        pcmProcessor.onaudioprocess = (event) => {
          if (pcmListenersRef.current.size === 0) return;
          const chunk: PcmCaptureChunk = {
            samples: new Float32Array(event.inputBuffer.getChannelData(0)),
            sampleRate: audioCtx.sampleRate,
            endedAt: performance.now(),
          };
          for (const listener of pcmListenersRef.current) listener(chunk);
        };
        pcmProcessorRef.current = pcmProcessor;
        pcmMuteRef.current = pcmMute;
      }

      streamRef.current = stream;
      setCaptureStream(stream);
      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      dataRef.current = new Float32Array(
        new ArrayBuffer(analyser.frequencyBinCount * Float32Array.BYTES_PER_ELEMENT)
      );
      lastUpdateRef.current = 0;

      // Fires when the user hits the browser's "Stop sharing" control.
      audioTracks[0].addEventListener("ended", stop);

      recordDiagnostic("capture-start", {
        audioTrackLabel: audioTracks[0].label,
        audioContextState: audioCtx.state,
        sampleRate: audioCtx.sampleRate,
      });
      setStatus("capturing");

      const bandValues = new Float64Array(BUCKET_COUNT);
      resetMusic();
      const tick = () => {
        const analyserNode = analyserRef.current;
        const data = dataRef.current;
        if (analyserNode && data) {
          const now = performance.now();
          // Slow frames: analyse the moments in between first, so short hits
          // (hi-hats, snares) aren't missed and the tempo stays right.
          const between = catchUpTimes(lastFedAt, now, catchUpSpanMs);
          if (between.length) {
            catchUp.getFloatTimeDomainData(catchUpPcm);
            for (const at of between) {
              const end = CATCH_UP_SIZE - Math.round(((now - at) / 1000) * audioCtx.sampleRate);
              const db = catchUpSpectrum.analyse(catchUpPcm, end);
              const catchUpBands = computeBands(db, audioCtx.sampleRate, FFT_SIZE);
              for (let i = 0; i < BUCKET_COUNT; i++) bandValues[i] = catchUpBands[`bucket${i + 1}`] || 0;
              feedMusic(bandValues, at, true);
            }
          }
          lastFedAt = now;
          analyserNode.getFloatFrequencyData(data);
          const frameBands = computeBands(data, audioCtx.sampleRate, analyserNode.fftSize);
          for (let i = 0; i < BUCKET_COUNT; i++) bandValues[i] = frameBands[`bucket${i + 1}`] || 0;
          feedMusic(bandValues, now);
          // React only needs a slow copy (diagnostics, the dev Lab).
          if (now - lastUpdateRef.current >= UPDATE_INTERVAL_MS) {
            lastUpdateRef.current = now;
            if (debug.includes("level")) {
              // The source can change (Linux output switch), so read the live one.
              const track = streamRef.current?.getAudioTracks()[0] ?? audioTracks[0];
              const settings = track.getSettings() as MediaTrackSettings;
              let peak = -Infinity;
              for (let i = 0; i < data.length; i++) if (data[i] > peak) peak = data[i];
              (window as unknown as { __vizjamLevel?: unknown }).__vizjamLevel = {
                peakDb: Math.round(peak),
                audio: track.readyState,
                muted: track.muted,
                video: stream.getVideoTracks()[0]?.readyState ?? "none",
                ctx: audioCtx.state,
                agc: settings.autoGainControl,
                aec: settings.echoCancellation,
              };
            }
            setBands(frameBands);
          }
        }
        scheduleTick();
      };
      // Analyse every frame while the window is showing. When it's hidden, a
      // companion screen (the Car Thing) may still be showing the visuals, so
      // keep analysing on a timer; with nobody watching, pause entirely.
      const scheduleTick = () => {
        if (!windowHidden()) {
          rafRef.current = requestAnimationFrame(tick);
        } else if (companionShowing()) {
          timerRef.current = window.setTimeout(tick, 33);
        }
      };
      scheduleTick();
      // Restart the loop on the right scheduler whenever that changes.
      if (visibilityRef.current) visibilityRef.current();
      visibilityRef.current = onVisibilityChange(() => {
        cancelAnimationFrame(rafRef.current);
        window.clearTimeout(timerRef.current);
        scheduleTick();
      });
    } catch (e) {
      // The picker being dismissed is not an error worth surfacing. (The
      // desktop app has no picker, so there it means a missing permission.)
      if (!isDesktopApp() && e instanceof DOMException && e.name === "NotAllowedError") {
        recordDiagnostic("capture-cancelled");
        setStatus("idle");
        return;
      }
      recordDiagnostic("capture-error", {
        message: e instanceof Error ? e.message : String(e),
      });
      setError(
        desktopPlatform() === "linux"
            ? "VizJam couldn't hear your computer's audio. It listens through PulseAudio or PipeWire."
            : desktopPlatform() === "windows"
              ? "VizJam couldn't hear your PC's audio. Check that a speaker or headphones are connected."
            : isDesktopApp()
          ? "VizJam needs permission to hear your Mac's audio."
          : e instanceof Error
            ? e.message
            : "Failed to start audio capture."
      );
      setStatus("error");
    } finally {
      startPendingRef.current = false;
    }
  }, [capturePcm, stop]);

  useEffect(() => () => stop(), [stop]);

  // The same sound can go to a TV that's showing VizJam.
  useEffect(() => setCastSound(captureStream), [captureStream]);

  // Desktop app: nothing to pick, so start listening as soon as we load.
  useEffect(() => {
    if (isDesktopApp()) start();
  }, [start]);

  // Linux app: when the default output changes (headphones, HDMI…), listen to
  // the new one in place, without stopping the visuals.
  useEffect(() => {
    const bridge = getBridge();
    if (desktopPlatform() !== "linux" || !bridge?.onAudioSourceChange) return;
    return bridge.onAudioSourceChange(async () => {
      const ctx = audioCtxRef.current;
      const analyser = analyserRef.current;
      if (!ctx || !analyser) {
        start();
        return;
      }
      try {
        const next = await openLinuxSystemAudio();
        const tracks = next.getAudioTracks();
        if (!tracks.length) return;
        const source = ctx.createMediaStreamSource(new MediaStream(tracks));
        source.connect(analyser);
        if (pcmProcessorRef.current) source.connect(pcmProcessorRef.current);
        sourceRef.current?.disconnect();
        streamRef.current?.getTracks().forEach((t) => t.stop());
        sourceRef.current = source;
        streamRef.current = next;
        setCaptureStream(next);
        tracks[0].addEventListener("ended", stop);
        recordDiagnostic("capture-switch", { audioTrackLabel: tracks[0].label });
      } catch (e) {
        recordDiagnostic("capture-error", { message: e instanceof Error ? e.message : String(e) });
      }
    });
  }, [start, stop]);

  return { bands, status, error, captureStream, subscribePcm, start, stop };
}
