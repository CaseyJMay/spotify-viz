// Shares the music engine's live state with companion screens (the Car Thing
// app) through the desktop app's local link. Publishes only while a screen is
// connected, about 30 times a second, folding the single-frame events (beats,
// rings, a climax) that happened in between into the next message.
import { onMusicFrame } from "../audio/live";
import { getBridge } from "./bridge";

export interface LinkFrame {
  /** 25 bands, quick response, 0-100. */
  s: number[];
  /** Bass breath, slow bass, overall energy, 0-1. */
  br: number;
  lo: number;
  e: number;
  /** Events since the last frame: 1 beat, 2 downbeat, 4 ring, 8 ring on a downbeat, 16 bass hit, 32 climax. */
  f: number;
  /** Strongest ring and bass hit levels in that time, 0-1. */
  rl: number;
  pl: number;
  /** Position within the beat and the bar, 0-1. */
  ph: number;
  bp: number;
  bpm: number;
  lk: 0 | 1;
  si: 0 | 1;
}

const INTERVAL_MS = 33;
const r2 = (v: number) => Math.round(Math.max(0, Math.min(1, v || 0)) * 100) / 100;

export function startLinkPublisher(): void {
  const link = getBridge()?.link;
  if (!link) return;
  let active = false;
  let flags = 0;
  let ringLevel = 0;
  let pulseLevel = 0;
  let last = 0;
  link.onActive((on) => {
    active = on;
  });
  onMusicFrame((m) => {
    if (!active) return;
    if (m.beat.isBeat) flags |= 1;
    if (m.beat.isDownbeat) flags |= 2;
    if (m.ring.fired) {
      flags |= m.ring.downbeat ? 12 : 4;
      ringLevel = Math.max(ringLevel, m.ring.level);
    }
    if (m.pulse.fired) {
      flags |= 16;
      pulseLevel = Math.max(pulseLevel, m.pulse.level);
    }
    if (m.section.climax) flags |= 32;
    const now = performance.now();
    if (now - last < INTERVAL_MS) return;
    last = now;
    const frame: LinkFrame = {
      s: m.spectrumFast.map((v) => Math.round(Math.max(0, Math.min(1, v || 0)) * 100)),
      br: r2(m.breath),
      lo: r2(m.low),
      e: r2(m.energy),
      f: flags,
      rl: r2(ringLevel),
      pl: r2(pulseLevel),
      ph: r2(m.beat.phase),
      bp: r2(m.beat.barPhase),
      bpm: Math.round(m.beat.bpm || 0),
      lk: m.beat.locked ? 1 : 0,
      si: m.silent ? 1 : 0,
    };
    link.publish(frame);
    flags = 0;
    ringLevel = pulseLevel = 0;
  });
}
