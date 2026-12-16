export interface Song {
  title: string;
  artists: string;
  album_cover: string;
  progress: number;
  is_playing: boolean;
  /** Track length in seconds, when known (desktop app). */
  duration?: number;
  /** Spotify's id for the track, when known (desktop app). */
  id?: string;
  /** Seconds into the track at the last reading, when known (desktop app). */
  position?: number;
  album?: string;
  artist_icon?: string;
  genres?: string[];
}

export interface Bands {
  [key: string]: number;
}

export interface Ripple {
  startTime: number;
  /** Height of the bass pulse that sent it, 0.6..1. */
  level: number;
  /** Sent by the first beat of a bar: drawn brighter. */
  downbeat: boolean;
}


export interface Config {
  ripples: boolean;
  bassThump: boolean;
  /** Show the artwork as the label of a spinning record. */
  vinyl: boolean;
  /** Black and white, with waves of colour on the big beats. */
  colorWave: "off" | "restore" | "prism";
  visualizer: string; // Visualizer ID (e.g., "radialBars", "lineWave", "fluidShapes")
  background: string;
}

