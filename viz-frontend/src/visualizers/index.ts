import { Visualizer } from "./types";
import { radialBarsVisualizer } from "./radialBars";
import { auroraRibbonsVisualizer } from "./auroraRibbons";
import { topographicEchoesVisualizer } from "./topographicEchoes";
import { orbitalSystemVisualizer } from "./orbitalSystem";

// Shown in this order in Settings, and cycled in this order with V.
export const VISUALIZERS: Record<string, Visualizer> = {
  orbitalSystem: orbitalSystemVisualizer,
  radialBars: radialBarsVisualizer,
  topographicEchoes: topographicEchoesVisualizer,
  auroraRibbons: auroraRibbonsVisualizer,
};

export const DEFAULT_VISUALIZER = "orbitalSystem";

export function getVisualizer(id: string): Visualizer {
  return VISUALIZERS[id] || VISUALIZERS[DEFAULT_VISUALIZER];
}

export function getVisualizerList(): Visualizer[] {
  return Object.values(VISUALIZERS);
}

export * from "./types";

