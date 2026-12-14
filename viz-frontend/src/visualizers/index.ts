import { Visualizer } from "./types";
import { radialBarsVisualizer } from "./radialBars";
import { lineWaveVisualizer } from "./lineWave";
import { fluidShapesVisualizer } from "./fluidShapes";
import { auroraRibbonsVisualizer } from "./auroraRibbons";
import { topographicEchoesVisualizer } from "./topographicEchoes";
import { orbitalSystemVisualizer } from "./orbitalSystem";
import { spectrumCascadeVisualizer } from "./spectrumCascade";

export const VISUALIZERS: Record<string, Visualizer> = {
  fluidShapes: fluidShapesVisualizer,
  auroraRibbons: auroraRibbonsVisualizer,
  topographicEchoes: topographicEchoesVisualizer,
  orbitalSystem: orbitalSystemVisualizer,
  spectrumCascade: spectrumCascadeVisualizer,
  radialBars: radialBarsVisualizer,
  lineWave: lineWaveVisualizer,
};

export const DEFAULT_VISUALIZER = "fluidShapes";

export function getVisualizer(id: string): Visualizer {
  return VISUALIZERS[id] || VISUALIZERS[DEFAULT_VISUALIZER];
}

export function getVisualizerList(): Visualizer[] {
  return Object.values(VISUALIZERS);
}

export * from "./types";

