/** How a summary row rolls up its children's progress (ADR-0052). */
export const PROGRESS_ROLLUP_MODES = ["Duration", "Effort", "Budget", "Equal"] as const;

export type ProgressRollupMode = (typeof PROGRESS_ROLLUP_MODES)[number];

export const DEFAULT_ROLLUP_MODE: ProgressRollupMode = "Duration";

export function isProgressRollupMode(value: unknown): value is ProgressRollupMode {
  return typeof value === "string" && (PROGRESS_ROLLUP_MODES as readonly string[]).includes(value);
}

/** Which days of the week count as working days on a schedule (ADR-0052). */
export const WORKING_DAYS_MODES = ["Calendar", "MonFri", "SunThu"] as const;

export type WorkingDaysMode = (typeof WORKING_DAYS_MODES)[number];

export function isWorkingDaysMode(value: unknown): value is WorkingDaysMode {
  return typeof value === "string" && (WORKING_DAYS_MODES as readonly string[]).includes(value);
}
