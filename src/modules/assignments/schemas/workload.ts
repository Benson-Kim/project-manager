import { z } from "zod";

/**
 * The workload heatmap: per person and week, the hours they can give against the hours their
 * assigned work asks for. Demand on projects the reader cannot open arrives already summed into
 * one unnamed row per week, with how many projects it stands for and none of them named.
 */

export const WORKLOAD_BANDS = ["under", "ok", "full", "over", "conflict"] as const;

export type WorkloadBand = (typeof WORKLOAD_BANDS)[number];

/** The longest stretch one read may ask for: a quarter and a bit, in weeks. */
export const MAX_WORKLOAD_WEEKS = 26;

const DAY_MS = 86_400_000;

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const ms = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
  }, "Pick a real date");

const dayValue = z
  .union([z.string(), z.date()])
  .transform((value) =>
    typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10),
  );

export const workloadInput = z
  .object({
    from: isoDay,
    to: isoDay,
    projectId: z.coerce.number().int().positive().nullish().default(null),
  })
  .refine((input) => input.from <= input.to, { message: "The window ends before it starts" })
  .refine(
    (input) =>
      (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / DAY_MS <
      MAX_WORKLOAD_WEEKS * 7,
    { message: "That is too long a stretch to read at once" },
  );

export type WorkloadInput = z.input<typeof workloadInput>;

export const workloadCellSchema = z
  .object({
    PersonId: z.number().int().positive(),
    DisplayName: z.string(),
    WeekStart: dayValue,
    CapacityHours: z.coerce.number(),
    DemandHours: z.coerce.number(),
    ActualHours: z.coerce.number(),
    UnestimatedCount: z.coerce.number().int().nonnegative(),
    Band: z.enum(WORKLOAD_BANDS),
  })
  .transform((row) => ({
    personId: row.PersonId,
    displayName: row.DisplayName,
    weekStart: row.WeekStart,
    capacityHours: row.CapacityHours,
    demandHours: row.DemandHours,
    actualHours: row.ActualHours,
    unestimatedCount: row.UnestimatedCount,
    band: row.Band,
  }));

export type WorkloadCell = z.output<typeof workloadCellSchema>;

export const workloadSplitSchema = z
  .object({
    PersonId: z.number().int().positive(),
    WeekStart: dayValue,
    ProjectId: z.number().int().positive().nullable(),
    ProjectName: z.string().nullable(),
    DemandHours: z.coerce.number().nullable(),
    ProjectCount: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    personId: row.PersonId,
    weekStart: row.WeekStart,
    projectId: row.ProjectId,
    projectName: row.ProjectId === null ? null : row.ProjectName,
    demandHours: row.DemandHours,
    projectCount: row.ProjectCount,
  }));

export type WorkloadSplit = z.output<typeof workloadSplitSchema>;

export interface Workload {
  cells: WorkloadCell[];
  splits: WorkloadSplit[];
}
