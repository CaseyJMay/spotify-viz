import { Bands, Song, Config, Ripple } from "../types";
import type { MusicState } from "../audio/engine";

export interface VisualizerParams {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  /** Everything the music engine hears; prefer this over raw bands. */
  music: MusicState;
  bands: Bands;
  song: Song;
  config: Config;
  gradientColors: string[];
  transitionProgress: number;
  albumImage: HTMLImageElement | null;
  ripples: Ripple[];
  menuVisible: boolean;
}

export interface Visualizer {
  name: string;
  description: string;
  draw: (params: VisualizerParams) => void;
}

