import type { FunMoment, FunDirectorTelemetry } from "./director";

export interface FunLabObservation {
  at: number;
  /** The engine's raw input bands this frame. */
  bands: number[];
  moment: FunMoment | null;
  tempoBpm: number;
  telemetry: FunDirectorTelemetry;
}
