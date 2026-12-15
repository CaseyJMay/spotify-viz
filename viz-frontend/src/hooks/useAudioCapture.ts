import { useCallback, useEffect, useRef, useState } from "react";
import { Bands } from "../types";
import { computeBands } from "../audio/buckets";
import { recordDiagnostic } from "../diagnostics";
import { getBridge, isDesktopApp } from "../native/bridge";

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
// Lower smoothing keeps the snappy response of the original raw-FFT pipeline.
const SMOOTHING_TIME_CONSTANT = 0.5;
// Throttle React state updates so the detection hooks/draw effect don't
// re-render 60x/sec; ~60ms keeps the old WebSocket cadence while removing the
// network hop and server-side throttle.
const UPDATE_INTERVAL_MS = 60;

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
  const pcmListenersRef = useRef(new Set<PcmCaptureListener>());
  const dataRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const rafRef = useRef<number>(0);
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
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCaptureStream(null);
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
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
      // video:true is required for Chrome to surface the audio-sharing option;
      // we drop the video track immediately since only audio is needed.
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { systemAudio: "include" } as MediaTrackConstraints,
      });

      const desktop = isDesktopApp();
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
            ? "VizJam couldn't hear your Mac's audio. Check its permission in System Settings › Privacy & Security."
            : 'No audio was shared. Re-share and make sure "Share tab audio" is checked.'
        );
        setStatus("error");
        return;
      }
      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(
        new MediaStream(audioTracks)
      );
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = SMOOTHING_TIME_CONSTANT;
      source.connect(analyser);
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

      const tick = () => {
        const analyserNode = analyserRef.current;
        const data = dataRef.current;
        if (analyserNode && data) {
          analyserNode.getFloatFrequencyData(data);
          const now = performance.now();
          if (now - lastUpdateRef.current >= UPDATE_INTERVAL_MS) {
            lastUpdateRef.current = now;
            if (debug.includes("level")) {
              let peak = -Infinity;
              for (let i = 0; i < data.length; i++) if (data[i] > peak) peak = data[i];
              (window as unknown as { __vizjamLevel?: unknown }).__vizjamLevel = {
                peakDb: Math.round(peak),
                audio: audioTracks[0].readyState,
                muted: audioTracks[0].muted,
                video: stream.getVideoTracks()[0]?.readyState ?? "none",
                ctx: audioCtx.state,
              };
            }
            setBands(computeBands(data, audioCtx.sampleRate, analyserNode.fftSize));
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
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
        isDesktopApp()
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

  // Desktop app: nothing to pick, so start listening as soon as we load.
  useEffect(() => {
    if (isDesktopApp()) start();
  }, [start]);

  return { bands, status, error, captureStream, subscribePcm, start, stop };
}
