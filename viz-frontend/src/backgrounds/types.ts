import { Bands, Song } from "../types";
import type { MusicState } from "../audio/engine";

export interface BackgroundParams {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  music: MusicState;
  bands: Bands;
  song: Song;
  gradientColors: string[];
  previousGradientColors: string[];
  transitionProgress: number;
  albumImage: HTMLImageElement | null;
}

export interface Background {
  name: string;
  description: string;
  draw: (params: BackgroundParams) => void;
}
