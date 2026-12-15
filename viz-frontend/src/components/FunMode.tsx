import React, { useCallback, useEffect, useRef, useState } from "react";
import type { Bands } from "../types";
import { recordDiagnostic } from "../diagnostics";
import { FUN_ASSETS, type FunAsset, type FunAssetKind } from "../funMode/assets";
import { createFunDirectorState, updateFunDirector, type FunMoment } from "../funMode/director";
import type { FunLabObservation } from "../funMode/labTypes";
import "./FunMode.css";

interface FunModeProps {
  bands: Bands;
  enabled: boolean;
  onToggle: () => void;
  onObservation?: (observation: FunLabObservation) => void;
  /** The floating FUN button; off where Settings has the switch. */
  showToggle?: boolean;
}

interface FunSpawn {
  id: number;
  src: string;
  kind: FunAssetKind;
  durationMs: number;
  sizePx: number;
  enterX: number;
  enterY: number;
  exitX: number;
  exitY: number;
  rotation: number;
}

interface FunAnalysisWindow {
  frames: number;
  maxBassLevel: number;
  maxBassRiseFactor: number;
  maxBassDominance: number;
  maxEnergy: number;
  beatOnsets: number;
  amplitudeQualifiedFrames: number;
  riseQualifiedFrames: number;
  dominanceQualifiedFrames: number;
  fullyShapedBassFrames: number;
}

function createAnalysisWindow(): FunAnalysisWindow {
  return {
    frames: 0,
    maxBassLevel: 0,
    maxBassRiseFactor: 0,
    maxBassDominance: 0,
    maxEnergy: 0,
    beatOnsets: 0,
    amplitudeQualifiedFrames: 0,
    riseQualifiedFrames: 0,
    dominanceQualifiedFrames: 0,
    fullyShapedBassFrames: 0,
  };
}

const PREWARM_ORDER: FunAssetKind[] = ["bass", "high-energy", "dance", "cute"];

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pickAsset(kind: FunAssetKind, avoidSource = ""): FunAsset {
  const pool = FUN_ASSETS[kind];
  let asset = pool[Math.floor(Math.random() * pool.length)];
  if (pool.length > 1 && asset.src === avoidSource) {
    asset = pool[(pool.indexOf(asset) + 1) % pool.length];
  }
  return asset;
}

function makeExit(width: number, height: number, sizePx: number) {
  const angle = randomBetween(-Math.PI, Math.PI);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const horizontalDistance = Math.abs(dx) < 0.05
    ? Number.POSITIVE_INFINITY
    : (width * 0.5 + sizePx * 0.75) / Math.abs(dx);
  const verticalDistance = Math.abs(dy) < 0.05
    ? Number.POSITIVE_INFINITY
    : (height * 0.52 + sizePx * 0.75) / Math.abs(dy);
  const distance = Math.min(horizontalDistance, verticalDistance) * 1.12;
  return {
    enterX: dx * distance * 0.1,
    enterY: dy * distance * 0.1,
    exitX: dx * distance,
    exitY: dy * distance,
  };
}

export const FunMode: React.FC<FunModeProps> = ({ bands, enabled, onToggle, onObservation, showToggle = false }) => {
  const [spawns, setSpawns] = useState<FunSpawn[]>([]);
  const directorRef = useRef(createFunDirectorState(performance.now()));
  const nextIdRef = useRef(1);
  const lastAssetRef = useRef<Record<FunAssetKind, string>>({
    dance: "",
    bass: "",
    "high-energy": "",
    cute: "",
  });
  const preparedAssetRef = useRef<Partial<Record<FunAssetKind, FunAsset>>>({});
  const preloaderRef = useRef<Partial<Record<FunAssetKind, HTMLImageElement>>>({});
  const wasEnabledRef = useRef(false);
  const analysisRef = useRef(createAnalysisWindow());
  const analysisLoggedAtRef = useRef(performance.now());

  const prepareNext = useCallback((kind: FunAssetKind) => {
    const asset = pickAsset(kind, lastAssetRef.current[kind]);
    const image = new Image();
    image.decoding = "async";
    preloaderRef.current[kind] = image;
    image.onload = () => {
      if (preloaderRef.current[kind] === image) preparedAssetRef.current[kind] = asset;
    };
    image.onerror = () => {
      if (preloaderRef.current[kind] === image) delete preloaderRef.current[kind];
    };
    image.src = asset.src;
  }, []);

  const launch = useCallback((moment: FunMoment) => {
    const prepared = preparedAssetRef.current[moment.kind];
    const asset = prepared || pickAsset(moment.kind, lastAssetRef.current[moment.kind]);
    delete preparedAssetRef.current[moment.kind];
    lastAssetRef.current[moment.kind] = asset.src;
    window.setTimeout(() => prepareNext(moment.kind), 0);

    const width = window.innerWidth;
    const height = window.innerHeight;
    const shortestSide = Math.min(width, height);
    const sizeFactor =
      moment.kind === "high-energy" ? 0.3 :
      moment.kind === "bass" ? 0.28 :
      moment.kind === "cute" ? 0.22 :
      0.24;
    const sizePx = Math.round(
      Math.min(360, Math.max(150, shortestSide * sizeFactor)) * randomBetween(0.9, 1.12)
    );
    const durationMs = Math.round(
      moment.kind === "high-energy"
        ? randomBetween(2100, 2700)
        : moment.kind === "bass"
          ? randomBetween(2400, 3100)
          : moment.kind === "cute"
            ? randomBetween(3000, 3800)
            : randomBetween(2800, 3600)
    );
    const path = makeExit(width, height, sizePx);
    const spawn: FunSpawn = {
      id: nextIdRef.current++,
      src: asset.src,
      kind: moment.kind,
      durationMs,
      sizePx,
      ...path,
      rotation: randomBetween(-14, 14),
    };

    setSpawns((current) => [...current.slice(-1), spawn]);
    recordDiagnostic("fun-mode-spawn", {
      kind: moment.kind,
      reason: moment.reason,
      intensity: Math.round(moment.intensity * 100) / 100,
      tempoBpm: moment.tempoBpm,
      bassLevel: Math.round(moment.bassLevel * 10) / 10,
      asset: asset.src.split("/").pop(),
      durationMs,
      cacheWarmed: Boolean(prepared),
    });
  }, [prepareNext]);

  useEffect(() => {
    const timers: number[] = [];
    if (enabled && !wasEnabledRef.current) {
      const now = performance.now();
      directorRef.current = createFunDirectorState(now);
      analysisRef.current = createAnalysisWindow();
      analysisLoggedAtRef.current = now;
      PREWARM_ORDER.forEach((kind, index) => {
        timers.push(window.setTimeout(() => prepareNext(kind), index * 450));
      });
    }
    if (!enabled) {
      setSpawns([]);
      preparedAssetRef.current = {};
      preloaderRef.current = {};
    }
    wasEnabledRef.current = enabled;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [enabled, prepareNext]);

  useEffect(() => {
    if (!enabled) return;
    const now = performance.now();
    const moment = updateFunDirector(directorRef.current, bands, now);
    const telemetry = directorRef.current.telemetry;
    const analysis = analysisRef.current;
    analysis.frames += 1;
    analysis.maxBassLevel = Math.max(analysis.maxBassLevel, telemetry.primaryBass);
    analysis.maxBassRiseFactor = Math.max(analysis.maxBassRiseFactor, telemetry.bassRiseFactor);
    analysis.maxBassDominance = Math.max(analysis.maxBassDominance, telemetry.bassDominance);
    analysis.maxEnergy = Math.max(analysis.maxEnergy, telemetry.energy);
    if (telemetry.beatOnset) analysis.beatOnsets += 1;
    if (telemetry.bassAmplitudeOk) analysis.amplitudeQualifiedFrames += 1;
    if (telemetry.bassRiseOk) analysis.riseQualifiedFrames += 1;
    if (telemetry.bassDominanceOk) analysis.dominanceQualifiedFrames += 1;
    if (
      telemetry.bassAmplitudeOk &&
      telemetry.bassRiseOk &&
      telemetry.bassDominanceOk
    ) analysis.fullyShapedBassFrames += 1;

    if (now - analysisLoggedAtRef.current >= 5000) {
      recordDiagnostic("fun-mode-analysis", {
        tempoBpm: directorRef.current.tempoBpm,
        frames: analysis.frames,
        maxBassLevel: Math.round(analysis.maxBassLevel * 10) / 10,
        maxBassRiseFactor: Math.round(analysis.maxBassRiseFactor * 100) / 100,
        maxBassDominance: Math.round(analysis.maxBassDominance * 100) / 100,
        maxEnergy: Math.round(analysis.maxEnergy * 10) / 10,
        beatOnsets: analysis.beatOnsets,
        amplitudeQualifiedFrames: analysis.amplitudeQualifiedFrames,
        riseQualifiedFrames: analysis.riseQualifiedFrames,
        dominanceQualifiedFrames: analysis.dominanceQualifiedFrames,
        fullyShapedBassFrames: analysis.fullyShapedBassFrames,
        bassArmed: directorRef.current.bassArmed,
        bassCooldownRemainingMs: Math.max(
          0,
          Math.round(6500 - (now - directorRef.current.lastBassAt))
        ),
      });
      analysisRef.current = createAnalysisWindow();
      analysisLoggedAtRef.current = now;
    }
    onObservation?.({
      at: now,
      bands: { ...bands },
      moment,
      tempoBpm: directorRef.current.tempoBpm,
      telemetry: { ...telemetry },
    });
    if (moment) launch(moment);
  }, [bands, enabled, launch, onObservation]);

  return (
    <>
      <div className="fun-mode-stage" aria-hidden="true">
        {spawns.map((spawn) => (
          <div
            className={"fun-mode-flight fun-mode-flight--" + spawn.kind}
            key={spawn.id}
            onAnimationEnd={() => setSpawns((current) => current.filter(({ id }) => id !== spawn.id))}
            style={{
              "--fun-duration": spawn.durationMs + "ms",
              "--fun-size": spawn.sizePx + "px",
              "--fun-enter-x": spawn.enterX + "px",
              "--fun-enter-y": spawn.enterY + "px",
              "--fun-exit-x": spawn.exitX + "px",
              "--fun-exit-y": spawn.exitY + "px",
              "--fun-rotation": spawn.rotation + "deg",
            } as React.CSSProperties}
          >
            <div className="fun-mode-aura" />
            <img src={spawn.src} alt="" draggable={false} decoding="async" loading="eager" />
          </div>
        ))}
      </div>
      {showToggle && (
      <button
        type="button"
        className={"fun-mode-toggle" + (enabled ? " fun-mode-toggle--active" : "")}
        aria-pressed={enabled}
        aria-label={(enabled ? "Disable" : "Enable") + " Fun Mode"}
        title={(enabled ? "Disable" : "Enable") + " Fun Mode"}
        onClick={onToggle}
        onMouseDown={(event) => event.preventDefault()}
      >
        <span className="fun-mode-toggle__spark">✦</span>
        <span>FUN</span>
      </button>
      )}
    </>
  );
};
