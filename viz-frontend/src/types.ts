export interface Song {
  title: string;
  artists: string;
  album_cover: string;
  progress: number;
  is_playing: boolean;
  /** Track length in seconds, when known (desktop app). */
  duration?: number;
  album?: string;
  artist_icon?: string;
  genres?: string[];
}

export interface Bands {
  [key: string]: number;
}

export interface Ripple {
  startTime: number;
}


export interface Config {
  ripples: boolean;
  bassThump: boolean;
  visualizer: string; // Visualizer ID (e.g., "radialBars", "lineWave", "fluidShapes")
  background: string;
}

