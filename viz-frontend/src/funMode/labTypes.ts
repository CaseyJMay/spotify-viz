import type { Bands } from "../types";
import type { FunMoment, FunDirectorTelemetry } from "./director";

export interface FunLabObservation {
  at: number;
  bands: Bands;
  moment: FunMoment | null;
  tempoBpm: number;
  telemetry: FunDirectorTelemetry;
}
