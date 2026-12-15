import { readTolerance, type ToleranceSubject } from "@/modules/governance/domain/tolerance-calc";

export interface StageToleranceFacts extends ToleranceSubject {
  stageId: number;
}

export type StageBreachReading = "red" | "exception";

export interface StageBreach {
  stageId: number;
  reading: StageBreachReading;
}

/** Stages whose own tolerances read Red, or that need an exception raised. */
export function stageBreaches(stages: readonly StageToleranceFacts[]): StageBreach[] {
  const breaches: StageBreach[] = [];
  for (const { stageId, ...subject } of stages) {
    const reading = readTolerance(subject);
    if (reading.overall === "Red") breaches.push({ stageId, reading: "red" });
    else if (reading.needsException) breaches.push({ stageId, reading: "exception" });
  }
  return breaches;
}
