import { z } from "zod";
import { messages } from "@/lib/messages";
import { rowVerSchema } from "./key-deliverable";
import { workingDayDiff, type WorkCalendar } from "./work-calendar";

/**
 * Baselines (app.ProjectBaseline, app.KeyDeliverableBaseline; migration 131): a named snapshot of
 * the work breakdown, drawn on the Gantt as grey bars with the start and finish variance, and read
 * by earned value as the plan it measures against.
 */

/** Must equal the width of app.ProjectBaseline.Name. */
export const BASELINE_NAME_MAX = 200;

/** usp_ProjectBaseline_List, and the row usp_ProjectBaseline_Capture answers with. */
export const baselineRowSchema = z.object({
  ProjectBaselineId: z.number().int().positive(),
  ProjectId: z.number().int().positive(),
  Name: z.string(),
  CapturedAtUtc: z.date(),
  CapturedBy: z.number().int(),
  CapturedByName: z.string().nullable(),
  /** NULL for a reader who may not see the financials, or when the budgets mixed currencies. */
  AuthorisedFinancialBudget: z.number().nullable(),
  ItemCount: z.number().int().nonnegative(),
  RowVer: rowVerSchema,
});

export type BaselineRow = z.infer<typeof baselineRowSchema>;

/** One deliverable as a baseline froze it. */
export interface BaselineItem {
  id: number;
  start: Date | null;
  end: Date | null;
  plannedHours: number | null;
  plannedBudget: number | null;
  isMilestone: boolean;
  isSummary: boolean;
  percentComplete: number | null;
  /** The item was deleted after the baseline was captured. */
  deletedSince: boolean;
}

/** usp_ProjectBaseline_GetById. */
export const baselineItemRowSchema = z
  .object({
    ProjectBaselineId: z.number().int().positive(),
    KeyDeliverableId: z.number().int().positive(),
    PlannedStart: z.date().nullable(),
    PlannedEnd: z.date().nullable(),
    PlannedHours: z.number().nonnegative().nullable(),
    PlannedBudget: z.number().nonnegative().nullable(),
    IsMilestone: z.boolean(),
    IsSummary: z.boolean(),
    PercentComplete: z.number().min(0).max(100).nullable(),
    IsDeletedSince: z.boolean(),
  })
  .transform((r): BaselineItem => ({
    id: r.KeyDeliverableId,
    start: r.PlannedStart,
    end: r.PlannedEnd,
    plannedHours: r.PlannedHours,
    plannedBudget: r.PlannedBudget,
    isMilestone: r.IsMilestone,
    isSummary: r.IsSummary,
    percentComplete: r.PercentComplete,
    deletedSince: r.IsDeletedSince,
  }));

const projectId = z.number().int().positive();
const baselineId = z.number().int().positive();

export const captureBaselineInput = z
  .object({
    projectId,
    name: z
      .string()
      .trim()
      .min(1, messages.keyDeliverables.schedule.baselineNameRequired)
      .max(BASELINE_NAME_MAX),
  })
  .strict();

export type CaptureBaselineInput = z.input<typeof captureBaselineInput>;

export const deleteBaselineInput = z.object({ baselineId, rowVer: rowVerSchema }).strict();

export type DeleteBaselineInput = z.input<typeof deleteBaselineInput>;

export const readBaselineInput = z.object({ baselineId }).strict();

export type ReadBaselineInput = z.input<typeof readBaselineInput>;

export interface BaselineVariance {
  /** Working days the start moved: positive is later than the baseline. */
  startDays: number | null;
  endDays: number | null;
}

/** How far an item's dates have moved from a baseline's, in working days; null where undated. */
export function baselineVariance(
  current: { start: Date | null; end: Date | null },
  baseline: Pick<BaselineItem, "start" | "end">,
  calendar: WorkCalendar,
): BaselineVariance {
  const diff = (from: Date | null, to: Date | null) =>
    from && to ? workingDayDiff(from, to, calendar) : null;
  return {
    startDays: diff(baseline.start, current.start),
    endDays: diff(baseline.end, current.end),
  };
}
