import { z } from "zod";
import type { ListSort } from "@/lib/list-params";
import { actorAccessFields } from "@/lib/auth/actor-access";
import type { LookupListKey } from "@/lib/lookup-lists";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import { registerCellsSchema } from "@/lib/custom-columns/register";
import { messages } from "@/lib/messages";

/**
 * Daily Activity (app.DailyActivity ← tblDailyActivityList) — zod contracts.
 * Row schema mirrors the SELECT shape of usp_DailyActivity_{Create,GetById,List,Update}.
 */

/**
 * Dropdown lists (ADR-0022, seeded by migration 018): the status (stored by
 * option id in ActivityStatusId), the contact method — Access data held ad-hoc
 * values such as "Questions I have", which records keep until changed — and the
 * task type (requirements row 76: "Admin, Technical, Review, etc.").
 */
export const DAILY_ACTIVITY_LISTS = [
  "daily-activity.status",
  "daily-activity.contact-method",
  "daily-activity.task-type",
] as const satisfies readonly LookupListKey[];

export const dailyActivityRowSchema = z.object({
  DailyActivityId: z.number().int(),
  ProjectId: z.number().int().nullable(),
  ActivityStatusId: z.number().int().nullable(),
  /** The status option's label (live or retired), joined by every proc that returns rows. */
  ActivityStatus: z.string().nullable(),
  Requester: z.string().nullable(),
  RequesterPersonId: z.number().int().positive().nullish(),
  RequesterPersonName: z.string().nullish(),
  Task: z.string().nullable(),
  MyActivity: z.string().nullable(),
  ActivityDate: z.date().nullable(),
  Comments: z.string().nullable(),
  RequestDate: z.date().nullable(),
  Status: z.string().nullable(),
  CompleteDate: z.date().nullable(),
  ContactMethod: z.string().nullable(),
  /** Hours, to the hundredth. */
  TimeSpent: z.number().nullable(),
  AssignedTo: z.string().nullable(),
  AssignedToPersonId: z.number().int().positive().nullish(),
  AssignedToPersonName: z.string().nullish(),
  TaskType: z.string().nullable(),
  Progress: z.number().int().nullable(),
  /** What the time was spent on, all in the activity's own project. */
  KeyDeliverableId: z.number().int().nullable(),
  BoardCardId: z.number().int().nullable(),
  FinancialLineId: z.number().int().nullable(),
  IsBillable: z.boolean(),
  /** The hourly rate when the time was logged, so a later rate change leaves it alone. */
  HourlyRateSnapshot: z.number().nullable(),
  /** A to-do is linked to it, and the one the reader may open; only usp_DailyActivity_GetById says. */
  HasTodo: z.boolean().optional(),
  TodoItemId: z.number().int().nullish(),
  TodoProjectId: z.number().int().nullish(),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type DailyActivityRow = z.infer<typeof dailyActivityRowSchema>;

export const dailyActivityListRowSchema = dailyActivityRowSchema
  .extend({
    /** The project's name — the datasheet's Project column (null: project-less). */
    ProjectName: z.string().nullable(),
    TotalCount: z.number().int(),
    ...actorAccessFields,
    CustomCellsJson: registerCellsSchema,
  })
  .transform(({ CustomCellsJson, ...row }) => ({ ...row, CustomCells: CustomCellsJson }));

export type DailyActivityListRow = z.output<typeof dailyActivityListRowSchema>;

/** A non-negative amount to the hundredth, at most `max`. */
const hundredths = (max: number, message: string) =>
  z
    .number({ message })
    .min(0, message)
    .max(max, message)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, message);

/** Decimal text for the proc, so the value is never passed as a float. */
export function hundredthsText(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toFixed(2);
}

export const MAX_TIME_SPENT = 9999.99;
export const MAX_HOURLY_RATE = 9_999_999_999.99;

export const createDailyActivityInput = z.object({
  projectId: z.number().int().positive().nullable(),
  activityStatusId: z.number().int().positive().nullish(),
  requester: z.string().trim().max(255).nullish(),
  requesterPersonId: z.number().int().positive().nullish(),
  task: z.string().trim().max(10_000).nullish(),
  myActivity: z.string().trim().max(10_000).nullish(),
  activityDate: z.coerce.date().nullish(),
  comments: z.string().trim().max(100_000).nullish(),
  requestDate: z.coerce.date().nullish(),
  status: z.string().trim().max(255).nullish(),
  completeDate: z.coerce.date().nullish(),
  contactMethod: z.string().trim().max(255).nullish(),
  timeSpent: hundredths(MAX_TIME_SPENT, messages.financialControl.time.invalidHours).nullish(),
  assignedTo: z.string().trim().max(255).nullish(),
  assignedToPersonId: z.number().int().positive().nullish(),
  taskType: z.string().trim().max(255).nullish(),
  progress: z.number().int().min(0).max(100).nullish(),
  keyDeliverableId: z.number().int().positive().nullish(),
  boardCardId: z.number().int().positive().nullish(),
  financialLineId: z.number().int().positive().nullish(),
  isBillable: z.boolean().optional(),
  hourlyRateSnapshot: hundredths(
    MAX_HOURLY_RATE,
    messages.financialControl.time.invalidRate,
  ).nullish(),
});

export type CreateDailyActivityInput = z.input<typeof createDailyActivityInput>;
export type CreateDailyActivityParsed = z.infer<typeof createDailyActivityInput>;

export const updateDailyActivityInput = createDailyActivityInput.extend({
  dailyActivityId: z.number().int().positive(),
  rowVer: rowVerSchema,
});

export type UpdateDailyActivityInput = z.input<typeof updateDailyActivityInput>;

export const deleteDailyActivityInput = z.object({
  dailyActivityId: z.coerce.number().int().positive(),
  rowVer: rowVerSchema,
});

export type DeleteDailyActivityInput = z.input<typeof deleteDailyActivityInput>;

/** usp_DailyActivityLink_ListOptions: what a project's time can be logged against. */
export const deliverableLinkOptionSchema = z.object({
  KeyDeliverableId: z.number().int(),
  Label: z.string(),
  PlannedHours: z.number().nullable(),
});
export const cardLinkOptionSchema = z.object({ BoardCardId: z.number().int(), Label: z.string() });
export const lineLinkOptionSchema = z.object({
  FinancialLineId: z.number().int(),
  Label: z.string(),
});

export interface LinkOption {
  value: string;
  label: string;
}

export interface DailyActivityLinkOptions {
  keyDeliverables: LinkOption[];
  boardCards: LinkOption[];
  financialLines: LinkOption[];
}

export const NO_LINK_OPTIONS: DailyActivityLinkOptions = {
  keyDeliverables: [],
  boardCards: [],
  financialLines: [],
};

export function toLinkOptions(sets: unknown[][]): DailyActivityLinkOptions {
  return {
    keyDeliverables: z
      .array(deliverableLinkOptionSchema)
      .parse(sets[0] ?? [])
      .map((o) => ({ value: String(o.KeyDeliverableId), label: o.Label })),
    boardCards: z
      .array(cardLinkOptionSchema)
      .parse(sets[1] ?? [])
      .map((o) => ({ value: String(o.BoardCardId), label: o.Label })),
    financialLines: z
      .array(lineLinkOptionSchema)
      .parse(sets[2] ?? [])
      .map((o) => ({ value: String(o.FinancialLineId), label: o.Label })),
  };
}

export const setDailyActivityProjectInput = z.object({
  dailyActivityId: z.coerce.number().int().positive(),
  rowVer: rowVerSchema,
  projectId: z
    .union([z.literal(""), z.literal("0"), z.null()])
    .transform(() => null)
    .or(z.coerce.number().int().positive()),
});

export type SetDailyActivityProjectInput = z.input<typeof setDailyActivityProjectInput>;

/**
 * The orders usp_DailyActivity_List applies (ADR-0016). The list leads with the
 * most recent request, which is what both daily-activity pages document; until
 * the direction became part of this constant they asked for it with
 * `listParams.dir ?? "desc"`, which the schema's own "asc" default made dead.
 */
export const DAILY_ACTIVITY_SORT: ListSort = {
  columns: ["RequestDate", "ActivityDate", "Status", "CompleteDate"],
  default: "RequestDate",
  defaultDir: "desc",
};
