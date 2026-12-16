import React, { useCallback, useEffect, useRef, useState } from "react";
import { getMusic, onMusicFrame } from "../audio/live";
import type { MusicState } from "../audio/engine";
import { recordDiagnostic } from "../diagnostics";
import { FUN_ASSETS, type FunAsset, type FunAssetKind } from "../funMode/assets";
import { createFunDirectorState, retargetToDownbeat, updateFunDirector, type FunMoment } from "../funMode/director";
import type { FunLabObservation } from "../funMode/labTypes";
import { BeatGif, preloadBeatGif } from "./BeatGif";
import "./FunMode.css";

interface FunModeProps {
  enabled: boolean;
  onObservation?: (observation: FunLabObservation) => void;
}

interface FunSpawn {
  id: number;
  src: string;
  beatAt?: number;
  kind: FunAssetKind;
  reason: FunMoment["reason"];
  /** Card size in px. */
  width: number;
  height: number;
  /** Card centre in px. */
  x: number;
  y: number;
  tilt: number;
  /** From the card's centre to the scene's (where it's born from the artwork). */
  fromX: number;
  fromY: number;
  /** How far it travels round the artwork while it's on screen. */
  orbitDeg: number;
  enterMs: number;
  holdMs: number;
  exitMs: number;
  beatMs: number;
}

interface PreparedAsset {
  asset: FunAsset;
  aspect: number;
}

interface FunAnalysisWindow {
  frames: number;
  beats: number;
  lockedFrames: number;
  maxEnergy: number;
  maxBass: number;
  sections: Record<string, number>;
}

function createAnalysisWindow(): FunAnalysisWindow {
  return { frames: 0, beats: 0, lockedFrames: 0, maxEnergy: 0, maxBass: 0, sections: {} };
}

const PREWARM_ORDER: FunAssetKind[] = ["high-energy", "bass"];
/** The artwork's radius on screen (the canvas draws it at this size). */
const ART_RADIUS = 150;

/** How each kind arrives, stays and leaves. */
/**
 * enterMs: the flight out of the artwork. A moment is born on its beat (as the
 * drop's shockwave leaves the centre) and glides to its place after it.
 */
const MOTION: Record<FunAssetKind, { enterMs: number; exitMs: number; size: number }> = {
  "high-energy": { enterMs: 460, exitMs: 420, size: 0.3 },
  bass: { enterMs: 420, exitMs: 440, size: 0.27 },
  dance: { enterMs: 500, exitMs: 520, size: 0.25 },
  cute: { enterMs: 650, exitMs: 900, size: 0.22 },
};

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** A random GIF of this kind, avoiding the ones shown most recently. */
function pickAsset(kind: FunAssetKind, recent: readonly string[] = []): FunAsset {
  // Fall back to the climax pool if this kind has nothing in it.
  const pool = FUN_ASSETS[kind].length > 0 ? FUN_ASSETS[kind] : FUN_ASSETS["high-energy"];
  const fresh = pool.filter((asset) => !recent.includes(asset.src));
  const choices = fresh.length > 0 ? fresh : pool;
  return choices[Math.floor(Math.random() * choices.length)];
}

/**
 * Where a card goes: beside the artwork (alternating sides) so it never covers
 * the art or the track card, or above it on narrow screens.
 */
function placeCard(width: number, height: number, side: number, cardW: number, cardH: number) {
  const cx = width / 2;
  const cy = height / 2;
  const gap = 56;
  const besideX = cx + side * (ART_RADIUS + gap + cardW / 2);
  const fitsBeside = besideX - cardW / 2 > 24 && besideX + cardW / 2 < width - 24;
  if (fitsBeside) {
    return { x: besideX + side * randomBetween(0, 40), y: cy + randomBetween(-0.12, 0.06) * height };
  }
  return { x: cx + randomBetween(-0.1, 0.1) * width, y: Math.max(cardH / 2 + 80, cy - ART_RADIUS - gap - cardH / 2) };
}

export const FunMode: React.FC<FunModeProps> = ({ enabled, onObservation }) => {
  const [spawns, setSpawns] = useState<FunSpawn[]>([]);
  const [flashes, setFlashes] = useState<number[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);
  const directorRef = useRef(createFunDirectorState(performance.now()));
  const epochRef = useRef(-1);
  const queueRef = useRef<FunMoment[]>([]);
  const nextIdRef = useRef(1);
  const sideRef = useRef(Math.random() < 0.5 ? -1 : 1);
  // The last few GIFs shown, so a sustained drop never repeats one.
  const recentAssetsRef = useRef<string[]>([]);
  const preparedAssetRef = useRef<Partial<Record<FunAssetKind, PreparedAsset>>>({});
  const preloaderRef = useRef<Partial<Record<FunAssetKind, HTMLImageElement>>>({});
  const wasEnabledRef = useRef(false);
  // Rave mode: while a moment is on screen the whole scene parties with it.
  const raveRef = useRef<RaveState | null>(null);
  const analysisRef = useRef(createAnalysisWindow());
  const analysisLoggedAtRef = useRef(performance.now());

  const prepareNext = useCallback((kind: FunAssetKind) => {
    const asset = pickAsset(kind, recentAssetsRef.current);
    const image = new Image();
    image.decoding = "async";
    preloaderRef.current[kind] = image;
    image.onload = () => {
      if (preloaderRef.current[kind] !== image) return;
      const aspect = image.naturalWidth > 0 && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 1;
      preparedAssetRef.current[kind] = { asset, aspect };
    };
    image.onerror = () => {
      if (preloaderRef.current[kind] === image) delete preloaderRef.current[kind];
    };
    image.src = asset.src;
    // Read its frame timings now, so it can lock to the beat the moment it lands.
    void preloadBeatGif(asset.src);
  }, []);

  const launch = useCallback((moment: FunMoment, now: number, chosen?: { asset: FunAsset; aspect: number }) => {
    const prepared = chosen ?? preparedAssetRef.current[moment.kind];
    const asset = prepared?.asset || pickAsset(moment.kind, recentAssetsRef.current);
    const aspect = Math.min(1.8, Math.max(0.62, prepared?.aspect ?? 1));
    recentAssetsRef.current = [asset.src, ...recentAssetsRef.current.filter((src) => src !== asset.src)].slice(0, 3);
    if (!chosen) {
      delete preparedAssetRef.current[moment.kind];
      window.setTimeout(() => prepareNext(moment.kind), 0);
    }

    const motion = MOTION[moment.kind];
    const width = window.innerWidth;
    const height = window.innerHeight;
    // Every moment is a climax now, so each one arrives big.
    const longest = Math.min(400, Math.max(170, Math.min(width, height) * motion.size * 1.25));
    const cardW = Math.round(aspect >= 1 ? longest : longest * aspect);
    const cardH = Math.round(aspect >= 1 ? longest / aspect : longest);
    sideRef.current = -sideRef.current;
    const { x, y } = placeCard(width, height, sideRef.current, cardW, cardH);
    const enterMs = motion.enterMs;
    const spawn: FunSpawn = {
      id: nextIdRef.current++,
      src: asset.src,
      beatAt: asset.beatAt,
      kind: moment.kind,
      reason: moment.reason,
      width: cardW,
      height: cardH,
      x,
      y,
      tilt: randomBetween(-3, 3),
      fromX: width / 2 - x,
      fromY: height / 2 - y,
      // Drift round the artwork, away from the side it came out on: like one of
      // Orbit's bodies, a little further for a longer stay.
      orbitDeg: -sideRef.current * Math.min(14, 4 + moment.holdMs / 900),
      enterMs,
      holdMs: moment.holdMs,
      exitMs: motion.exitMs,
      beatMs: moment.beatMs || 500,
    };

    setSpawns((current) => [...current.slice(-1), spawn]);
    // A follow-up in a sustained drop carries the rave on (no fade, no reset of
    // the colour cycle) and lands with a smaller punch and no shockwave. A drop
    // sweeps the scene's colours halfway round the wheel.
    const sustaining = moment.reason === "sustain" && raveRef.current !== null;
    const previous = raveRef.current;
    const keep = sustaining && previous;
    raveRef.current = {
      start: sustaining && previous ? previous.start : moment.at,
      end: moment.at + spawn.holdMs + spawn.exitMs,
      exitMs: spawn.exitMs,
      lastBeat: previous && sustaining ? previous.lastBeat : -1,
      bars: previous && sustaining ? previous.bars : 0,
      rock: previous && sustaining ? previous.rock : 1,
      punchAt: moment.at,
      punch: moment.reason === "sustain" ? 0.5 : 1,
      hue: previous ? previous.hue : 0,
      hueTarget: (previous ? previous.hueTarget : 0) + (keep ? 0 : 180),
      beatEnv: previous ? previous.beatEnv : 0,
      side: previous ? previous.side : 0,
      spin: previous ? previous.spin : Math.random() * 360,
      lastAt: previous ? previous.lastAt : moment.at,
    };
    if (moment.reason !== "sustain") setFlashes((current) => [...current.slice(-1), spawn.id]);
    recordDiagnostic("fun-mode-spawn", {
      kind: moment.kind,
      reason: moment.reason,
      intensity: Math.round(moment.intensity * 100) / 100,
      tempoBpm: moment.tempoBpm,
      bassLevel: Math.round(moment.bassLevel * 10) / 10,
      asset: asset.src.split("/").pop(),
      landsInMs: Math.round(moment.at - now),
      holdMs: Math.round(moment.holdMs),
      cacheWarmed: Boolean(prepared),
    });
  }, [prepareNext]);

  useEffect(() => {
    const timers: number[] = [];
    if (enabled && !wasEnabledRef.current) {
      const now = performance.now();
      directorRef.current = createFunDirectorState(now);
      queueRef.current = [];
      analysisRef.current = createAnalysisWindow();
      analysisLoggedAtRef.current = now;
      PREWARM_ORDER.forEach((kind, index) => {
        timers.push(window.setTimeout(() => prepareNext(kind), index * 450));
      });
    }
    if (!enabled) {
      setSpawns([]);
      setFlashes([]);
      queueRef.current = [];
      raveRef.current = null;
      endRave();
      preparedAssetRef.current = {};
      preloaderRef.current = {};
    }
    wasEnabledRef.current = enabled;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [enabled, prepareNext]);

  // The director hears every analysed frame, so it never misses a beat. Its
  // moments wait in a queue until it's time to start arriving.
  useEffect(() => {
    if (!enabled) return;
    return onMusicFrame((music) => {
      const now = music.time;
      stageRef.current?.style.setProperty("--fun-pulse", music.pulse.value.toFixed(3));
      updateRave(raveRef, music, now);

      // A new song, restart or seek: anything still waiting was for the old one.
      if (music.songEpoch !== epochRef.current) {
        epochRef.current = music.songEpoch;
        queueRef.current = [];
      }
      const moment = updateFunDirector(directorRef.current, music, now);
      if (moment) {
        // A drop replaces anything still waiting; otherwise keep one in line.
        queueRef.current = [moment];
      }
      if (music.silent) queueRef.current = [];
      while (queueRef.current.length > 0) {
        const next = queueRef.current[0];
        if (next.reason !== "drop") next.at = retargetToDownbeat(music, next.at, now);
        // Released on its beat: that's when it bursts out of the artwork.
        if (now < next.at) break;
        queueRef.current.shift();
        launch(next, now);
      }

      const telemetry = directorRef.current.telemetry;
      const analysis = analysisRef.current;
      analysis.frames += 1;
      if (telemetry.beat) analysis.beats += 1;
      if (telemetry.locked) analysis.lockedFrames += 1;
      analysis.maxEnergy = Math.max(analysis.maxEnergy, telemetry.energy);
      analysis.maxBass = Math.max(analysis.maxBass, telemetry.bass);
      analysis.sections[telemetry.section] = (analysis.sections[telemetry.section] ?? 0) + 1;

      if (now - analysisLoggedAtRef.current >= 5000) {
        recordDiagnostic("fun-mode-analysis", {
          tempoBpm: telemetry.tempoBpm,
          beatConfidence: Math.round(telemetry.beatConfidence * 100) / 100,
          frames: analysis.frames,
          beats: analysis.beats,
          lockedShare: Math.round((analysis.lockedFrames / Math.max(1, analysis.frames)) * 100) / 100,
          maxEnergy: Math.round(analysis.maxEnergy * 100) / 100,
          maxBass: Math.round(analysis.maxBass * 100) / 100,
          sections: analysis.sections,
        });
        analysisRef.current = createAnalysisWindow();
        analysisLoggedAtRef.current = now;
      }
      if (onObservation) {
        onObservation({
          at: now,
          songEpoch: music.songEpoch,
          bands: music.input.slice(),
          moment,
          tempoBpm: telemetry.tempoBpm,
          telemetry: { ...telemetry },
        });
      }
    });
  }, [enabled, launch, onObservation]);

  // Training: play a chosen GIF right now, with the full rave.
  useEffect(() => {
    if (!enabled) return;
    const onPlay = (event: Event) => {
      const src = (event as CustomEvent<string>).detail;
      const entry = (Object.entries(FUN_ASSETS) as Array<[FunAssetKind, readonly FunAsset[]]>)
        .map(([kind, list]) => ({ kind, asset: list.find((item) => item.src === src) }))
        .find((item) => item.asset);
      if (!entry?.asset) return;
      const { kind, asset } = entry;
      const now = performance.now();
      const music = getMusic();
      const beatMs = music.beat.locked && music.beat.bpm > 0 ? 60000 / music.beat.bpm : 0;
      const show = (aspect: number) => launch({
        kind,
        intensity: 1,
        at: now + 60,
        holdMs: beatMs ? Math.min(5200, Math.max(3000, beatMs * 8)) : 4000,
        beatMs,
        reason: "drop",
        tempoBpm: Math.round(music.beat.bpm) || 0,
        bassLevel: music.low,
      }, now, { asset: asset as FunAsset, aspect });
      const image = new Image();
      image.onload = () => show(image.naturalWidth / Math.max(1, image.naturalHeight));
      image.onerror = () => show(1);
      image.src = asset.src;
      void preloadBeatGif(asset.src);
    };
    window.addEventListener(PLAY_GIF_EVENT, onPlay);
    return () => window.removeEventListener(PLAY_GIF_EVENT, onPlay);
  }, [enabled, launch]);

  return (
    <div className="fun-stage" ref={stageRef} aria-hidden="true">
      <div className="fun-wash" />
      <div className="fun-lights" />
      {flashes.map((id) => (
        <div className="fun-bloom" key={"bloom-" + id}>
          <i />
          <i />
          <i
            onAnimationEnd={() => setFlashes((current) => current.filter((item) => item !== id))}
          />
        </div>
      ))}
      <div className="fun-world">
      {spawns.map((spawn) => (
        <div
          className={"fun-flight fun-flight--" + spawn.kind}
          key={spawn.id}
          style={{
            left: spawn.x + "px",
            top: spawn.y + "px",
            width: spawn.width + "px",
            height: spawn.height + "px",
            "--fun-enter": spawn.enterMs + "ms",
            // It starts to leave as the next one is born, holdMs after its own birth.
            "--fun-hold": Math.max(0, spawn.holdMs - spawn.enterMs) + "ms",
            "--fun-exit": spawn.exitMs + "ms",
            "--fun-beat": spawn.beatMs + "ms",
            "--fun-tilt": spawn.tilt + "deg",
            "--fun-from-x": spawn.fromX + "px",
            "--fun-from-y": spawn.fromY + "px",
            // The orbit turns about the scene's centre, given relative to the card.
            "--fun-origin": `${spawn.fromX + spawn.width / 2}px ${spawn.fromY + spawn.height / 2}px`,
            "--fun-orbit": spawn.orbitDeg + "deg",
          } as React.CSSProperties}
          onAnimationEnd={(event) => {
            if (event.animationName === "fun-out") {
              setSpawns((current) => current.filter(({ id }) => id !== spawn.id));
            }
          }}
        >
          <div className="fun-orbit">
            <div className="fun-drift">
              <div className="fun-ring" />
              <div className="fun-card">
                <BeatGif src={spawn.src} beatAt={spawn.beatAt} width={spawn.width} height={spawn.height} />
              </div>
            </div>
          </div>
        </div>
      ))}
      </div>
    </div>
  );
};

type RaveState = {
  start: number;
  end: number;
  exitMs: number;
  lastBeat: number;
  bars: number;
  rock: number;
  /** When the latest animation landed, and how hard its zoom punch is (0..1). */
  punchAt: number;
  punch: number;
  /** The scene's hue shift: glides toward its target (+180 on a drop, +38 a bar). */
  hue: number;
  hueTarget: number;
  /** Smoothed beat envelope, which side the stage lights favour (-1..1), and the light fields' turn. */
  beatEnv: number;
  side: number;
  spin: number;
  lastAt: number;
};

/**
 * Drive rave mode's CSS variables (on the root, so the visualizer canvas can
 * use them too). Everything is eased: no value jumps between frames.
 *   --rave        0..1  how much of the rave is on (fades in on landing, out on exit)
 *   --rave-beat   0..1  on every beat/bass hit: a ~30 ms rise, easing away across the beat
 *   --rave-punch  0..1  the landing hit: a ~70 ms rise, decaying over ~0.5 s
 *   --rave-hue    deg   the scene's hue shift, gliding (a drop sweeps it 180 deg)
 *   --rave-hn           the same, unitless, for colours
 *   --rave-rock   -1|1  alternates every beat
 *   --rave-side   -1..1 the same, eased: which edge's stage light is lit (the card turns to it)
 *   --rave-left/right 0..1  the stage lights at each edge, trading sides each beat
 *   --rave-spin   deg   the light fields' slow turn (a quarter turn a bar)
 */
function updateRave(raveRef: { current: RaveState | null }, music: MusicState, now: number): void {
  const rave = raveRef.current;
  const root = document.documentElement;
  if (!rave) return;
  if (now >= rave.end) {
    raveRef.current = null;
    endRave();
    return;
  }
  if (now < rave.start) return;
  const sinceStart = now - rave.start;
  const untilEnd = rave.end - now;
  const level = Math.min(1, sinceStart / 160, untilEnd / rave.exitMs);
  const dt = Math.min(100, Math.max(0, now - rave.lastAt));
  rave.lastAt = now;
  const ease = (ms: number) => 1 - Math.exp(-dt / ms);
  const { beat } = music;
  if (beat.isBeat && beat.count !== rave.lastBeat) {
    rave.lastBeat = beat.count;
    rave.rock = -rave.rock;
    if (beat.isDownbeat) {
      rave.bars += 1;
      rave.hueTarget += 38;
    }
  }
  const hit = Math.max(music.pulse.value, beat.locked ? beat.pulse * 0.8 : 0);
  rave.beatEnv += (hit - rave.beatEnv) * ease(hit > rave.beatEnv ? 30 : 90);
  rave.hue += (rave.hueTarget - rave.hue) * ease(420);
  rave.side += (rave.rock - rave.side) * ease(160);
  const barMs = beat.locked && beat.bpm > 0 ? 240000 / beat.bpm : 2000;
  rave.spin = (rave.spin + (dt / barMs) * 90) % 360;
  const t = now - rave.punchAt;
  const punch = t >= 0 ? rave.punch * (1 - Math.exp(-t / 70)) * Math.exp(-t / 520) * 1.35 : 0;
  const lights = 0.35 + 0.65 * rave.beatEnv;
  document.body.classList.add("is-raving");
  root.style.setProperty("--rave", level.toFixed(3));
  root.style.setProperty("--rave-beat", rave.beatEnv.toFixed(3));
  root.style.setProperty("--rave-punch", Math.min(1, punch).toFixed(3));
  root.style.setProperty("--rave-hue", rave.hue.toFixed(1) + "deg");
  root.style.setProperty("--rave-hn", rave.hue.toFixed(1));
  root.style.setProperty("--rave-rock", String(rave.rock));
  root.style.setProperty("--rave-side", rave.side.toFixed(3));
  root.style.setProperty("--rave-left", (lights * (0.5 - 0.5 * rave.side)).toFixed(3));
  root.style.setProperty("--rave-right", (lights * (0.5 + 0.5 * rave.side)).toFixed(3));
  root.style.setProperty("--rave-spin", rave.spin.toFixed(1) + "deg");
}

function endRave(): void {
  document.body.classList.remove("is-raving");
  const root = document.documentElement;
  for (const name of ["--rave", "--rave-beat", "--rave-punch", "--rave-left", "--rave-right", "--rave-side"]) root.style.setProperty(name, "0");
}

const PLAY_GIF_EVENT = "vizjam:play-fun-gif";

/** Play one of Fun Mode's GIFs now (used by the training screen). */
export function playFunGif(src: string): void {
  window.dispatchEvent(new CustomEvent(PLAY_GIF_EVENT, { detail: src }));
}
