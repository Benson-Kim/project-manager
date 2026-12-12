import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import type { LookupList } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";

/**
 * How work flows across a board (dbo.usp_Board_GetMetrics), and the opt-in link from a board's
 * columns to the status of the deliverables its cards carry. SQL computes every figure, the 50th
 * and 85th percentiles included; this file parses the four result sets and shapes them for the
 * drawer, which shows each chart's numbers as text beside it.
 */

const F = messages.boardFlow;

/** The longest range one read may cover, as the proc allows (two years). */
export const FLOW_RANGE_MAX_DAYS = 731;

/** The range the drawer opens on: the 90 days up to today, as the proc's own default. */
export const FLOW_DEFAULT_DAYS = 90;

const DAY_MS = 86_400_000;

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

const calendarDay = z.string().refine(isCalendarDay, F.dayRequired);

export const boardMetricsInput = z
  .object({
    boardId: z.number().int().positive(),
    from: calendarDay,
    to: calendarDay,
  })
  .strict()
  .refine((input) => input.from <= input.to, { message: F.rangeOrder, path: ["to"] })
  .refine((input) => dayNumber(input.to) - dayNumber(input.from) <= FLOW_RANGE_MAX_DAYS, {
    message: F.rangeLength,
    path: ["from"],
  });

export type BoardMetricsInput = z.input<typeof boardMetricsInput>;

/** "YYYY-MM-DD" for `today` minus the default span, and today. */
export function defaultFlowRange(today: string): { from: string; to: string } {
  const from = new Date((dayNumber(today) - FLOW_DEFAULT_DAYS) * DAY_MS).toISOString().slice(0, 10);
  return { from, to: today };
}

/** A SQL DATE arrives as a Date at midnight UTC; the drawer works in "YYYY-MM-DD". */
const day = z
  .union([z.string(), z.date()])
  .transform((value) =>
    typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10),
  );

const days = z.coerce.number();

export const flowTimesRowSchema = z.object({
  LeadTimeP50: days.nullable(),
  LeadTimeP85: days.nullable(),
  CycleTimeP50: days.nullable(),
  CycleTimeP85: days.nullable(),
});

export const flowWeekRowSchema = z.object({
  WeekStart: day,
  Completed: z.number().int().nonnegative(),
});

export const flowAgeingRowSchema = z.object({
  BoardCardId: z.number().int(),
  Title: z.string().nullable(),
  ColumnName: z.string(),
  AgeDays: days,
});

export const flowBurndownRowSchema = z.object({
  SprintId: z.number().int(),
  Day: day,
  Remaining: days.nullable(),
  IdealRemaining: days,
});

export type FlowTimesRow = z.infer<typeof flowTimesRowSchema>;
export type FlowWeekRow = z.infer<typeof flowWeekRowSchema>;
export type FlowAgeingRow = z.infer<typeof flowAgeingRowSchema>;
export type FlowBurndownRow = z.infer<typeof flowBurndownRowSchema>;

export interface BoardMetrics {
  times: FlowTimesRow;
  weeks: FlowWeekRow[];
  ageing: FlowAgeingRow[];
  burndown: FlowBurndownRow[];
}

const NO_TIMES: FlowTimesRow = {
  LeadTimeP50: null,
  LeadTimeP85: null,
  CycleTimeP50: null,
  CycleTimeP85: null,
};

/** The four result sets of usp_Board_GetMetrics, each parsed with its own schema. */
export function parseBoardMetrics(sets: readonly (readonly unknown[] | undefined)[]): BoardMetrics {
  const [times = [], weeks = [], ageing = [], burndown = []] = sets;
  return {
    times: times[0] === undefined ? NO_TIMES : flowTimesRowSchema.parse(times[0]),
    weeks: weeks.map((row) => flowWeekRowSchema.parse(row)),
    ageing: ageing.map((row) => flowAgeingRowSchema.parse(row)),
    burndown: burndown.map((row) => flowBurndownRowSchema.parse(row)),
  };
}

/** A figure in days as text: one decimal, "<0.1" for a sliver, null when there is none. */
export function flowDays(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value > 0 && value < 0.05) return "<0.1";
  return (Math.round(value * 10) / 10).toFixed(1);
}

export interface FlowSprint {
  sprintId: number;
  name: string;
  days: FlowBurndownRow[];
  /** The tallest value in the sprint, so its bars share one scale. */
  peak: number;
}

export interface FlowSummary {
  /** Lead and cycle time, P50 and P85, as text; null where no card was finished. */
  lead: { p50: string | null; p85: string | null };
  cycle: { p50: string | null; p85: string | null };
  anyFinished: boolean;
  weeks: FlowWeekRow[];
  totalFinished: number;
  weekPeak: number;
  ageing: FlowAgeingRow[];
  agePeak: number;
  sprints: FlowSprint[];
}

/**
 * What the drawer draws, from one read. Burndown rows are grouped by sprint in the order the proc
 * sends them, and each sprint takes its name from the board.
 */
export function summariseFlow(
  metrics: BoardMetrics,
  sprintNames: ReadonlyMap<number, string>,
): FlowSummary {
  const { times } = metrics;
  const totalFinished = metrics.weeks.reduce((sum, week) => sum + week.Completed, 0);
  const sprints = new Map<number, FlowSprint>();
  for (const row of metrics.burndown) {
    let sprint = sprints.get(row.SprintId);
    if (!sprint) {
      sprint = {
        sprintId: row.SprintId,
        name: sprintNames.get(row.SprintId) ?? F.sprintFallback(row.SprintId),
        days: [],
        peak: 0,
      };
      sprints.set(row.SprintId, sprint);
    }
    sprint.days.push(row);
    sprint.peak = Math.max(sprint.peak, row.Remaining ?? 0, row.IdealRemaining);
  }
  return {
    lead: { p50: flowDays(times.LeadTimeP50), p85: flowDays(times.LeadTimeP85) },
    cycle: { p50: flowDays(times.CycleTimeP50), p85: flowDays(times.CycleTimeP85) },
    anyFinished: times.LeadTimeP50 !== null,
    weeks: metrics.weeks,
    totalFinished,
    weekPeak: Math.max(0, ...metrics.weeks.map((week) => week.Completed)),
    ageing: metrics.ageing,
    agePeak: Math.max(0, ...metrics.ageing.map((card) => card.AgeDays)),
    sprints: [...sprints.values()],
  };
}

/** A bar's height as a share of the chart, with a sliver for any value above zero. */
export function barPercent(value: number | null, peak: number): number {
  if (value === null || value <= 0 || peak <= 0) return 0;
  return Math.max(3, Math.min(100, (value / peak) * 100));
}

/** The status list a board column may map to: the one the deliverable screens use. */
export const DELIVERABLE_STATUS_LIST = "key-deliverable.status" as const;

/**
 * What a column's "Sets deliverable status to" offers: the live statuses in the list's order, and
 * the column's own mapping when the list has since lost it, so saving the column keeps it rather
 * than clearing it unseen. Nothing else: the proc accepts only those.
 */
export function mappedStatusChoices(
  list: LookupList | undefined,
  current: string | null,
): string[] {
  const live = (list?.options ?? []).map((option) => option.label);
  return current && !live.includes(current) ? [...live, current] : live;
}
