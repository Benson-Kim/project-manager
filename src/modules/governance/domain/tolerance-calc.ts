import type { RagStatus } from "../schemas/stage-tolerance";

/**
 * The tolerance evaluator: pure functions, no I/O and no dates of its own, so the view, the
 * reports and the tests all read one rule.
 *
 * Manage by exception means a level runs itself until it forecasts a breach of what the board
 * allowed it. The reading is the share of the allowance consumed:
 *   Green  — under 80 per cent of the allowance consumed, including anything ahead of plan.
 *   Amber  — 80 per cent or more consumed, up to and including the allowance itself.
 *   Red    — past the allowance: the forecast end is later than the planned end plus the days
 *            allowed, or the forecast cost is above the baseline plus the cost allowed.
 * A dimension with no allowance set has no reading at all (null), which is not Green: the board
 * has simply not said what it allows there yet.
 */

/** One dimension's reading. */
export interface DimensionReading {
  /** How far past plan the forecast is: days late, or money over. Negative is ahead of plan. */
  variance: number | null;
  /** What the board allowed in the direction the variance runs. */
  allowance: number | null;
  /** The share of that allowance consumed; 1 is exactly on the limit. */
  consumed: number | null;
  status: RagStatus | null;
}

export interface ToleranceReading {
  time: DimensionReading;
  cost: DimensionReading;
  /** The board's own reading of the tolerances that are words rather than figures. */
  manual: RagStatus | null;
  /** The worst of the three; null while nothing has been set. */
  overall: RagStatus | null;
  /** Whether the level should be drafting an exception report. */
  needsException: boolean;
}

/** What the evaluator needs about one level and the tolerances held against it. */
export interface ToleranceSubject {
  plannedEnd: Date | null;
  /** The end the level now expects: its actual end once it has one, else its forecast. */
  forecastEnd: Date | null;
  baselineBudget: number | null;
  /** The cost the level now expects. */
  forecastCost: number | null;
  timePlusDays: number | null;
  timeMinusDays: number | null;
  costPlusPct: number | null;
  costMinusPct: number | null;
  costPlusAmount: number | null;
  costMinusAmount: number | null;
  manualStatus: RagStatus | null;
}

export const AMBER_AT = 0.8;
export const AMBER_AT_PCT = Math.round(AMBER_AT * 100);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const EMPTY: DimensionReading = { variance: null, allowance: null, consumed: null, status: null };

/** Whole days from the first date to the second, counted from the calendar dates alone. */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / MS_PER_DAY);
}

const usable = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * One dimension, given how far past plan it is and what is allowed in each direction. The
 * allowance that applies is the one on the side the variance runs; a variance of exactly zero
 * reads against the allowance for overrun, because that is the side a level drifts towards.
 */
export function readDimension(
  variance: number | null,
  plusAllowance: number | null,
  minusAllowance: number | null,
): DimensionReading {
  if (!usable(variance)) return EMPTY;
  const allowance = variance < 0 ? minusAllowance : plusAllowance;
  if (!usable(allowance) || allowance < 0) return { ...EMPTY, variance };

  const magnitude = Math.abs(variance);
  // A zero allowance leaves no room at all: any drift at all is past it.
  if (allowance === 0) {
    const status: RagStatus = magnitude > 0 ? "Red" : "Amber";
    return { variance, allowance, consumed: magnitude > 0 ? Infinity : 1, status };
  }

  const consumed = magnitude / allowance;
  const status: RagStatus = consumed > 1 ? "Red" : consumed >= AMBER_AT ? "Amber" : "Green";
  return { variance, allowance, consumed, status };
}

/**
 * The cost allowance in one direction. A board that wrote both a percentage and a cash figure
 * meant both to hold, so the tighter of the two governs; a percentage needs a baseline to mean
 * anything, and without one only the cash figure is left.
 */
export function costAllowance(
  baselineBudget: number | null,
  pct: number | null,
  amount: number | null,
): number | null {
  const fromPct =
    usable(pct) && usable(baselineBudget) ? (Math.abs(baselineBudget) * pct) / 100 : null;
  const fromAmount = usable(amount) ? amount : null;
  if (fromPct === null) return fromAmount;
  if (fromAmount === null) return fromPct;
  return Math.min(fromPct, fromAmount);
}

const RANK: Record<RagStatus, number> = { Green: 0, Amber: 1, Red: 2 };

/** The worst reading among those that exist; null when none does. */
export function worstStatus(...statuses: (RagStatus | null)[]): RagStatus | null {
  return statuses.reduce<RagStatus | null>(
    (worst, status) =>
      status === null ? worst : worst === null || RANK[status] > RANK[worst] ? status : worst,
    null,
  );
}

/** The whole reading for one level: time, cost, the board's own word, and the worst of them. */
export function readTolerance(subject: ToleranceSubject): ToleranceReading {
  const timeVariance =
    subject.plannedEnd && subject.forecastEnd
      ? daysBetween(subject.plannedEnd, subject.forecastEnd)
      : null;
  const time = readDimension(timeVariance, subject.timePlusDays, subject.timeMinusDays);

  const costVariance =
    usable(subject.baselineBudget) && usable(subject.forecastCost)
      ? subject.forecastCost - subject.baselineBudget
      : null;
  const cost = readDimension(
    costVariance,
    costAllowance(subject.baselineBudget, subject.costPlusPct, subject.costPlusAmount),
    costAllowance(subject.baselineBudget, subject.costMinusPct, subject.costMinusAmount),
  );

  const manual = subject.manualStatus ?? null;
  const overall = worstStatus(time.status, cost.status, manual);
  return { time, cost, manual, overall, needsException: overall === "Amber" || overall === "Red" };
}

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

/** The time clause, or nothing at all when there are no dates to compare. */
function timeClause(reading: DimensionReading): string | null {
  const { variance, allowance, status } = reading;
  if (variance === null) return null;

  const drift =
    variance === 0
      ? "ending on the planned date"
      : variance > 0
        ? `ending ${days(variance)} later than planned`
        : `ending ${days(Math.abs(variance))} earlier than planned`;

  if (allowance === null) return `Time: ${drift}, with no time allowance set.`;
  const against = standing(status, allowance, days(allowance));
  return `Time: ${drift}, ${against}.`;
}

function standing(status: RagStatus | null, allowance: number, allowed: string): string {
  if (status === "Red") return `past the ${allowed} allowed`;
  if (status === "Amber" && allowance > 0) {
    return `${AMBER_AT_PCT}% or more of the ${allowed} allowed`;
  }
  return `within the ${allowed} allowed`;
}

/** The cost clause. Without a forecast spend there is no reading, and that is what it says. */
function costClause(subject: ToleranceSubject, reading: DimensionReading): string | null {
  if (reading.variance !== null && reading.allowance !== null) {
    const over = reading.variance > 0;
    const movement = over
      ? `forecast ${reading.variance.toFixed(2)} above the stage budget`
      : reading.variance < 0
        ? `forecast ${Math.abs(reading.variance).toFixed(2)} below the stage budget`
        : "forecast exactly at the stage budget";
    const against = standing(reading.status, reading.allowance, reading.allowance.toFixed(2));
    return `Cost: ${movement}, ${against}.`;
  }

  const hasCostAllowance =
    subject.costPlusPct !== null ||
    subject.costMinusPct !== null ||
    subject.costPlusAmount !== null ||
    subject.costMinusAmount !== null;
  if (subject.baselineBudget === null && !hasCostAllowance) return null;
  return "Cost: no forecast spend is recorded for this stage, so cost cannot be read.";
}

/** Where a level stands against what the board allowed it, one plain sentence for each part. */
export function toleranceSentences(subject: ToleranceSubject): string[] {
  const reading = readTolerance(subject);
  const parts = [timeClause(reading.time), costClause(subject, reading.cost)].filter(
    (part): part is string => part !== null,
  );

  if (reading.manual !== null) parts.push(`The board's own reading is ${reading.manual}.`);
  if (reading.overall !== null) {
    parts.push(
      reading.needsException
        ? `Overall ${reading.overall}: an exception report is due.`
        : `Overall ${reading.overall}.`,
    );
  }

  return parts;
}

/**
 * The sentences as one paragraph, for the documents that have to print a tolerance status. Null
 * when nothing has been set and nothing has happened, so a report leaves the line out rather than
 * printing an empty reading.
 */
export function summariseTolerance(subject: ToleranceSubject): string | null {
  const parts = toleranceSentences(subject);
  return parts.length === 0 ? null : parts.join(" ");
}
