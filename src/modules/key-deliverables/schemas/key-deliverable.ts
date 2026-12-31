import { z } from "zod";
import type { ListSort } from "@/lib/list-params";
import { actorAccessFields } from "@/lib/auth/actor-access";
import { OPTION_COLORS, type LookupListKey } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { visibilityScopeSchema } from "@/lib/visibility";
import { moscowSchema } from "@/modules/requirements/schemas/moscow";
import { requirementText } from "@/modules/requirements/schemas/requirement-form";
import {
  requirementTypeSchema,
  solutionTypeSchema,
} from "@/modules/requirements/schemas/requirement-types";
import { DEPENDENCY_TYPES, LAG_MAX_DAYS, LAG_MIN_DAYS, type WbsLink } from "./wbs-dependencies";
import {
  DEFAULT_ROLLUP_MODE,
  PROGRESS_ROLLUP_MODES,
  utcDay,
  type ProgressRollupMode,
  type WbsItem,
  type WbsRequirement,
} from "./wbs";
import {
  DEFAULT_WORKWEEK_MASK,
  WORKING_DAYS_MODES,
  WORKWEEK_MASK_MAX,
  WORKWEEK_MASK_MIN,
  type WorkingDaysMode,
} from "./work-calendar";

/**
 * KeyDeliverable (app.KeyDeliverable ← tblKeyRequirementsDeliverable) — zod
 * contracts for module #9. Row schema mirrors the SELECT shape of
 * usp_KeyDeliverable_{Create,GetById,List,Update} exactly;
 * CAST(RowVer AS BIGINT) arrives as a string and is coerced.
 *
 * Schema changes (migration 015):
 * - RequestedDate: nullable date — when the deliverable was requested.
 * - Deadline: maps to "expected date" in the UI (label only, column unchanged).
 * - AssignedToStakeholderId: removed; replaced by junction table.
 * - AssigneeNames: comma-separated display string from junction table.
 * - AssigneesJson: JSON array [{id, name}] from junction table.
 *
 * Actual date (migration 055): ActualDate, the day the item was really reached, against
 * StartDate, the day it is aimed at. Optional, so a row from an older database still parses.
 *
 * Work breakdown (migration 032, ADR-0027): ParentKeyDeliverableId, SortOrder,
 * StartDate (the bar's first day; Deadline is its last), Color, HasChildren
 * (a parent's dates are rolled up from its sub-items) and, from GetById only,
 * SubItemCount (the items below it that a delete also removes). Optional so a row
 * from a database before 032 still parses.
 */
export const rowVerSchema = z.coerce.number().int().nonnegative();

/**
 * Dropdown lists (ADR-0022; seeded by migration 018 from the source data's
 * "Pending", "In Progress", "Important"…). The statuses statusToCompletion()
 * and isOverdue() read by name are locked in the list.
 */
export const KEY_DELIVERABLE_LISTS = [
  "key-deliverable.status",
  "key-deliverable.priority",
] as const satisfies readonly LookupListKey[];

/** Parsed junction-table assignee entry. */
export const assigneeEntrySchema = z.object({
  id: z.coerce.number().int().positive(),
  name: z.string(),
});
export type AssigneeEntry = z.infer<typeof assigneeEntrySchema>;

/** Parse the AssigneesJson column returned by all procs.
 *  Only null / empty string maps to []; any parse or schema error propagates
 *  so that database drift or malformed data surfaces at the repository boundary
 *  rather than silently replacing valid assignees with an empty set. */
export function parseAssigneesJson(raw: unknown): AssigneeEntry[] {
  if (raw === null || raw === undefined || raw === "") return [];
  if (typeof raw !== "string") throw new Error(`AssigneesJson must be a string, got ${typeof raw}`);
  const trimmed = raw.trim();
  if (trimmed === "") return [];
  const arr: unknown = JSON.parse(trimmed); // throws on malformed JSON
  if (!Array.isArray(arr))
    throw new Error(`AssigneesJson must be a JSON array, got ${JSON.stringify(arr)}`);
  return arr.map((a) => assigneeEntrySchema.parse(a)); // throws on schema mismatch
}

/** One entry of GanttData's RequirementsJson (ADR-0036). */
const requirementEntrySchema = z
  .object({
    id: z.number().int().positive(),
    type: requirementTypeSchema,
    ref: z.string().min(1),
    requirement: z.string(),
    isMet: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean),
    sortOrder: z.number().int(),
    rowVer: rowVerSchema,
    placeRowVer: rowVerSchema,
    /** Migration 051 (ADR-0052). Optional, so an entry from a database before it still parses. */
    parentId: z.number().int().positive().nullable().optional(),
    moscow: moscowSchema.nullable().optional(),
    criteria: z.string().nullable().optional(),
    estimateDays: z.number().nonnegative().nullable().optional(),
    ownerId: z.number().int().positive().nullable().optional(),
    ownerName: z.string().nullable().optional(),
  })
  .transform((r): WbsRequirement => ({
    id: r.id,
    type: r.type,
    ref: r.ref,
    text: r.requirement,
    isMet: r.isMet,
    sortOrder: r.sortOrder,
    rowVer: r.rowVer,
    placeRowVer: r.placeRowVer,
    parentId: r.parentId ?? null,
    moscow: r.moscow ?? null,
    criteria: r.criteria ?? null,
    estimateDays: r.estimateDays ?? null,
    ownerId: r.ownerId ?? null,
    ownerName: r.ownerName ?? null,
  }));

/** NULL is []; malformed JSON throws, as in parseAssigneesJson. */
export function parseRequirementsJson(raw: unknown): WbsRequirement[] {
  if (raw === null || raw === undefined || raw === "") return [];
  if (typeof raw !== "string") {
    throw new Error(`RequirementsJson must be a string, got ${typeof raw}`);
  }
  const arr: unknown = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new Error("RequirementsJson must be a JSON array");
  return arr
    .map((r) => requirementEntrySchema.parse(r))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

/** One entry of GanttData's PredecessorsJson (ADR-0046). The successor is the row it came on. */
const predecessorEntrySchema = z.object({
  id: z.number().int().positive(),
  predecessorId: z.number().int().positive(),
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int(),
  rowVer: rowVerSchema,
});

/** NULL is []; malformed JSON throws, as in parseAssigneesJson. */
export function parsePredecessorsJson(raw: unknown, successorId: number): WbsLink[] {
  if (raw === null || raw === undefined || raw === "") return [];
  if (typeof raw !== "string") {
    throw new Error(`PredecessorsJson must be a string, got ${typeof raw}`);
  }
  const arr: unknown = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new Error("PredecessorsJson must be a JSON array");
  return arr
    .map((r) => predecessorEntrySchema.parse(r))
    .map((r): WbsLink => ({
      id: r.id,
      predecessorId: r.predecessorId,
      successorId,
      type: r.type,
      lagDays: r.lagDays,
      rowVer: r.rowVer,
    }))
    .sort((a, b) => a.id - b.id);
}

/** A bar colour: a palette key (CK_KeyDeliverable_Color); NULL takes the parent's. */
export const wbsColorSchema = z.enum(OPTION_COLORS).nullable();

export const keyDeliverableRowSchema = z
  .object({
    KeyDeliverableId: z.number().int(),
    ProjectId: z.number().int().nullable(),
    KeyRequirement: z.string().nullable(),
    ParentKeyDeliverableId: z.number().int().nullable().optional(),
    SortOrder: z.number().int().optional(),
    RequestedDate: z.date().nullable().optional(),
    StartDate: z.date().nullable().optional(),
    Deadline: z.date().nullable(),
    ActualDate: z.date().nullable().optional(),
    Priority: z.string().nullable(),
    Status: z.string().nullable(),
    Color: wbsColorSchema.optional(),
    IsMilestone: z.boolean().optional(),
    HasChildren: z.boolean().optional(),
    SubItemCount: z.number().int().nonnegative().optional(),
    /** Migration 051 (ADR-0052); optional, as the work breakdown columns are. */
    Budget: z.number().nonnegative().nullable().optional(),
    /** Migration 131; optional, so a row from a database before it still parses. */
    PercentComplete: z.number().min(0).max(100).nullable().optional(),
    PlannedHours: z.number().nonnegative().nullable().optional(),
    Note: z.string().nullable().optional(),
    VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
    CreatedAtUtc: z.date(),
    UpdatedAtUtc: z.date().nullable(),
    RowVer: rowVerSchema,
    AssigneeNames: z.string().nullable().optional(),
    AssigneesJson: z.unknown().optional(),
  })
  .transform((r) => ({
    ...r,
    Assignees: parseAssigneesJson(r.AssigneesJson),
  }));

export type KeyDeliverableRow = z.infer<typeof keyDeliverableRowSchema>;

export const keyDeliverableListRowSchema = keyDeliverableRowSchema.and(
  z.object({
    TotalCount: z.number().int(),
    /** "1.2.3", the item's number in its project's breakdown. */
    WbsCode: z.string().nullable().optional(),
    /** Percent done, stated or worked out; at 100 the item is not overdue. */
    Progress: z.number().min(0).max(100).nullable().optional(),
    ...actorAccessFields,
  }),
);

export type KeyDeliverableListRow = z.infer<typeof keyDeliverableListRowSchema>;

/** usp_KeyDeliverable_GanttData row: one item of the project's work breakdown. */
export const wbsRowSchema = z
  .object({
    KeyDeliverableId: z.number().int(),
    ProjectId: z.number().int().nullable(),
    ParentKeyDeliverableId: z.number().int().nullable(),
    SortOrder: z.number().int(),
    KeyRequirement: z.string().nullable(),
    RequestedDate: z.date().nullable(),
    StartDate: z.date().nullable(),
    Deadline: z.date().nullable(),
    /** Optional, so a row from a database before migration 055 still parses as unrecorded. */
    ActualDate: z.date().nullable().optional(),
    Priority: z.string().nullable(),
    Status: z.string().nullable(),
    Color: wbsColorSchema,
    /** Optional, so a row from a database before migration 043 still parses as a task. */
    IsMilestone: z.boolean().optional(),
    AssigneeNames: z.string().nullable().optional(),
    AssigneesJson: z.unknown().optional(),
    RequirementsJson: z.unknown().optional(),
    /** Optional, so a row from a database before migration 044 still parses with no links. */
    PredecessorsJson: z.unknown().optional(),
    /** Optional, so a row from a database before migration 051 still parses (ADR-0052). */
    Budget: z.number().nonnegative().nullable().optional(),
    /** Optional, so a row from a database before migration 131 still parses as not stated. */
    PercentComplete: z.number().min(0).max(100).nullable().optional(),
    PlannedHours: z.number().nonnegative().nullable().optional(),
    Note: z.string().nullable().optional(),
    VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
    CreatedAtUtc: z.date(),
    RowVer: rowVerSchema,
  })
  .transform((r): WbsItem => ({
    id: r.KeyDeliverableId,
    parentId: r.ParentKeyDeliverableId,
    sortOrder: r.SortOrder,
    name: r.KeyRequirement ?? "",
    requestedDate: r.RequestedDate,
    start: r.StartDate,
    end: r.Deadline,
    actualDate: r.ActualDate ?? null,
    status: r.Status,
    priority: r.Priority,
    color: r.Color,
    isMilestone: r.IsMilestone ?? false,
    assigneeNames: r.AssigneeNames?.trim() || null,
    assignees: parseAssigneesJson(r.AssigneesJson),
    requirements: parseRequirementsJson(r.RequirementsJson),
    budget: r.Budget ?? null,
    percentComplete: r.PercentComplete ?? null,
    plannedHours: r.PlannedHours ?? null,
    note: r.Note ?? null,
    visibilityScope: r.VisibilityScope,
    rowVer: r.RowVer,
  }));

/**
 * The project columns on every usp_KeyDeliverable_GanttData row (on its one
 * row when the project has no items yet).
 */
export const wbsWindowSchema = z.object({
  ProjectStartDate: z.date().nullable(),
  ProjectEndDate: z.date().nullable(),
  Stamp: z.coerce.number().int().nonnegative(),
  /** Migration 131; optional, so a database before it reads as every day, rolled by duration. */
  ProgressRollupMode: z.enum(PROGRESS_ROLLUP_MODES).optional(),
  WorkingDaysMode: z.enum(WORKING_DAYS_MODES).optional(),
  WorkweekMask: z.number().int().min(WORKWEEK_MASK_MIN).max(WORKWEEK_MASK_MAX).optional(),
  /** On the first row only: the statutory holidays, a JSON array of YYYY-MM-DD strings. */
  HolidaysJson: z.string().nullable().optional(),
});

/** usp_KeyDeliverable_GanttData sends at most this many holidays (its TOP). */
export const MAX_GANTT_HOLIDAYS = 4000;

const holidayList = z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(MAX_GANTT_HOLIDAYS);

/** NULL is none; malformed JSON throws, as in parseAssigneesJson. */
export function parseHolidaysJson(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined || raw === "") return [];
  return holidayList.parse(JSON.parse(raw));
}

/** The project's working week and statutory holidays, as calendarFor takes them. */
export interface WbsWorkingDays {
  mode: WorkingDaysMode;
  workweekMask: number;
  holidays: string[];
}

export const EVERY_DAY_WORKING: WbsWorkingDays = {
  mode: "Calendar",
  workweekMask: DEFAULT_WORKWEEK_MASK,
  holidays: [],
};

/** The schedule settings on a GanttData row, with a database before migration 131 read as before. */
export function scheduleSettingsOf(
  row: z.infer<typeof wbsWindowSchema> | undefined,
  holidays: string[],
): { rollupMode: ProgressRollupMode; workingDays: WbsWorkingDays } {
  return {
    rollupMode: row?.ProgressRollupMode ?? DEFAULT_ROLLUP_MODE,
    workingDays: {
      mode: row?.WorkingDaysMode ?? "Calendar",
      workweekMask: row?.WorkweekMask ?? DEFAULT_WORKWEEK_MASK,
      holidays,
    },
  };
}

/** The project's breakdown and its window (for a first item's default dates). */
export interface WbsData {
  items: WbsItem[];
  /**
   * Every dependency in the project, flattened from each row's predecessors (ADR-0046). They stay
   * out of WbsItem so the tree functions have no reason to change.
   */
  links: WbsLink[];
  projectStart: Date | null;
  projectEnd: Date | null;
  /** Orders two reads of the breakdown: the larger one is the newer. */
  stamp: number;
  /** How a parent weighs its sub-items' progress (migration 131). */
  rollupMode: ProgressRollupMode;
  /** The working calendar the schedule counts in; plain data, so it crosses to the client. */
  workingDays: WbsWorkingDays;
}

/** Lives with the progress rule it feeds (schemas/wbs.ts); re-exported for the list views. */
export { statusToCompletion } from "./wbs";

/** DECIMAL(19, 2), capped where a JS number still holds every cent exactly. */
export const MAX_BUDGET = 9_999_999_999_999.99;

const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** A blank form value is no budget, never 0. */
export const budgetSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.coerce
    .number({ error: messages.keyDeliverables.budgetInvalid })
    .min(0, messages.keyDeliverables.budgetInvalid)
    .max(MAX_BUDGET, messages.keyDeliverables.budgetInvalid)
    .refine(twoDecimals, messages.keyDeliverables.budgetInvalid)
    .nullable(),
);

/** DECIMAL(9, 2): CK_KeyDeliverable_PlannedHours keeps it at 0 or more. */
export const MAX_PLANNED_HOURS = 9_999_999.99;

const blankIsNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** A blank form value is "not stated", never 0 (CK_KeyDeliverable_PercentComplete). */
export const percentCompleteSchema = z.preprocess(
  blankIsNull,
  z.coerce
    .number({ error: messages.keyDeliverables.schedule.percentInvalid })
    .min(0, messages.keyDeliverables.schedule.percentInvalid)
    .max(100, messages.keyDeliverables.schedule.percentInvalid)
    .refine(twoDecimals, messages.keyDeliverables.schedule.percentInvalid)
    .nullable(),
);

/** A blank form value is no planned effort, never 0. */
export const plannedHoursSchema = z.preprocess(
  blankIsNull,
  z.coerce
    .number({ error: messages.keyDeliverables.schedule.hoursInvalid })
    .min(0, messages.keyDeliverables.schedule.hoursInvalid)
    .max(MAX_PLANNED_HOURS, messages.keyDeliverables.schedule.hoursInvalid)
    .refine(twoDecimals, messages.keyDeliverables.schedule.hoursInvalid)
    .nullable(),
);

/** usp_KeyDeliverable_SetNote and usp_KeyDeliverable_SetPlanNote refuse more. */
export const MAX_NOTE_LENGTH = 8000;

const noteText = z.string().max(MAX_NOTE_LENGTH, messages.keyDeliverables.noteTooLong);

/** The longest name an item can have, which everything that copies the name must accept. */
export const MAX_ITEM_NAME_LENGTH = 4000;

const deliverableFields = {
  projectId: z.number().int().positive(),
  keyRequirement: z.string().trim().min(1).max(MAX_ITEM_NAME_LENGTH),
  requestedDate: z.coerce.date().nullish(),
  startDate: z.coerce.date().nullish(),
  deadline: z.coerce.date().nullish(),
  /** The day it was really reached (migration 055); blank is nobody having said yet. */
  actualDate: z.coerce.date().nullish(),
  assigneeIds: z.array(z.number().int().positive()).nullish(),
  priority: z.string().trim().max(255).nullish(),
  status: z.string().trim().max(255).nullish(),
  /** Omitted = keep the colour (update); null = the parent's colour. */
  color: wbsColorSchema.optional(),
  /** Omitted = keep the budget (update) or none (create); null clears it (ADR-0052). */
  budget: budgetSchema.optional(),
  /** Omitted = keep (update) or not stated (create); null clears it (migration 131). */
  percentComplete: percentCompleteSchema.optional(),
  plannedHours: plannedHoursSchema.optional(),
  visibilityScope: visibilityScopeSchema.optional(),
};

const itemId = z.number().int().positive();

/** A new deliverable goes under parentId (null = top level), after the sibling afterId or last. */
export const createKeyDeliverableInput = z.object({
  ...deliverableFields,
  parentId: itemId.nullish(),
  afterId: itemId.nullish(),
  /** Create it as a date rather than a span (ADR-0046). Deliberately not in `deliverableFields`:
   *  an update never carries the flag, so a details-sheet save cannot convert an item. */
  isMilestone: z.boolean().optional(),
});

export type CreateKeyDeliverableInput = z.input<typeof createKeyDeliverableInput>;
export type CreateKeyDeliverableParsed = z.infer<typeof createKeyDeliverableInput>;

export const updateKeyDeliverableInput = z.object({
  ...deliverableFields,
  keyDeliverableId: itemId,
  rowVer: rowVerSchema,
});

export type UpdateKeyDeliverableInput = z.input<typeof updateKeyDeliverableInput>;
export type UpdateKeyDeliverableParsed = z.infer<typeof updateKeyDeliverableInput>;

export const deleteKeyDeliverableInput = z.object({
  keyDeliverableId: z.coerce.number().int().positive(),
  rowVer: rowVerSchema,
});

export type DeleteKeyDeliverableInput = z.input<typeof deleteKeyDeliverableInput>;

/** A bar's day: a real date between 1900 and 2200, at UTC midnight. */
const wbsDay = z.coerce
  .date()
  .refine((d) => {
    const year = d.getUTCFullYear();
    return !Number.isNaN(d.getTime()) && year >= 1900 && year <= 2200;
  }, messages.keyDeliverables.invalidDate)
  .transform(utcDay);

const endNotBeforeStart = {
  path: ["end"],
  message: messages.errors.dateOrder(
    messages.keyDeliverables.deadline,
    messages.keyDeliverables.startDate,
  ),
};

/** Work breakdown edits (ADR-0027): JSON from the editor, not FormData. */
export const addWbsItemInput = z
  .object({
    projectId: itemId,
    name: z
      .string()
      .trim()
      .min(1, messages.keyDeliverables.deliverableRequired)
      .max(MAX_ITEM_NAME_LENGTH),
    parentId: itemId.nullable(),
    afterId: itemId.nullable(),
    start: wbsDay,
    end: wbsDay,
    /** A milestone starts out as a date: both ends are the same day (ADR-0046). */
    isMilestone: z.boolean().optional().default(false),
  })
  .refine((v) => v.end.getTime() >= v.start.getTime(), endNotBeforeStart)
  .refine((v) => !v.isMilestone || v.end.getTime() === v.start.getTime(), {
    path: ["end"],
    message: messages.keyDeliverables.wbs.milestoneOneDay,
  });

export type AddWbsItemInput = z.input<typeof addWbsItemInput>;

export const moveWbsItemInput = z.object({
  id: itemId,
  parentId: itemId.nullable(),
  position: z.number().int().min(1).max(100_000),
  rowVer: rowVerSchema,
});

export type MoveWbsItemInput = z.input<typeof moveWbsItemInput>;

export const rescheduleWbsItemInput = z
  .object({ id: itemId, start: wbsDay, end: wbsDay, rowVer: rowVerSchema })
  .refine((v) => v.end.getTime() >= v.start.getTime(), endNotBeforeStart);

export type RescheduleWbsItemInput = z.input<typeof rescheduleWbsItemInput>;

export const renameWbsItemInput = z.object({
  id: itemId,
  name: z
    .string()
    .trim()
    .min(1, messages.keyDeliverables.deliverableRequired)
    .max(MAX_ITEM_NAME_LENGTH),
  rowVer: rowVerSchema,
});

export type RenameWbsItemInput = z.input<typeof renameWbsItemInput>;

export const deleteWbsItemInput = z.object({ id: itemId, rowVer: rowVerSchema });

export type DeleteWbsItemInput = z.input<typeof deleteWbsItemInput>;

/** Null clears the status; the proc checks the list. */
export const setWbsStatusInput = z.object({
  id: itemId,
  status: z.string().trim().max(255).nullable(),
  rowVer: rowVerSchema,
});

export type SetWbsStatusInput = z.input<typeof setWbsStatusInput>;

/**
 * Turn one item into a milestone or back into a task (ADR-0046). Nothing else travels with it: the
 * flag never rides along on a details-sheet save, so this is the one way it changes.
 */
export const setWbsMilestoneInput = z.object({
  id: itemId,
  isMilestone: z.boolean(),
  rowVer: rowVerSchema,
});

export type SetWbsMilestoneInput = z.input<typeof setWbsMilestoneInput>;

/**
 * Link two items in sequence (ADR-0046). The type and the lag are explicit fields, never spread
 * from a form, so nothing else can ride along; the proc refuses a self-link, a duplicate pair, an
 * ancestor pair and a cycle under the project lock.
 */
export const linkWbsItemsInput = z.object({
  predecessorId: itemId,
  successorId: itemId,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.coerce.number().int().min(LAG_MIN_DAYS).max(LAG_MAX_DAYS).default(0),
});

export type LinkWbsItemsInput = z.input<typeof linkWbsItemsInput>;

/** Change a link's type or lag. Its ends never move: re-pointing one is an unlink and a link. */
export const relinkWbsItemsInput = z.object({
  id: itemId,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.coerce.number().int().min(LAG_MIN_DAYS).max(LAG_MAX_DAYS),
  rowVer: rowVerSchema,
});

export type RelinkWbsItemsInput = z.input<typeof relinkWbsItemsInput>;

export const unlinkWbsItemsInput = z.object({ id: itemId, rowVer: rowVerSchema });

export type UnlinkWbsItemsInput = z.input<typeof unlinkWbsItemsInput>;

/**
 * Cascade requirement edits (ADR-0037). A requirement is a project-level record (the requirements
 * module owns it); from the WBS it is created already allocated to one deliverable, edited, moved
 * within a deliverable's list, or taken off one deliverable. Wording rule reused from that module.
 */
export const addRequirementInput = z.object({
  projectId: z.coerce.number().int().positive(),
  itemId,
  type: solutionTypeSchema,
  text: requirementText,
  /** The quick-add's chips (ADR-0052); a parent makes it a sub-requirement of that one. */
  moscow: moscowSchema.nullable().optional(),
  parentRequirementId: itemId.nullable().optional(),
  /** The business or stakeholder requirement it meets; the proc refuses any other kind or project. */
  meetsId: itemId.nullable().optional(),
});

export type AddRequirementInput = z.input<typeof addRequirementInput>;

export const updateRequirementInput = z.object({
  id: itemId,
  type: requirementTypeSchema,
  text: requirementText,
  isMet: z.boolean(),
  rowVer: rowVerSchema,
});

export type UpdateRequirementInput = z.input<typeof updateRequirementInput>;

export const moveRequirementInput = z.object({
  itemId,
  id: itemId,
  position: z.number().int().min(1).max(100_000),
  rowVer: rowVerSchema,
});

export type MoveRequirementInput = z.input<typeof moveRequirementInput>;

export const removeRequirementInput = z.object({ itemId, id: itemId, rowVer: rowVerSchema });

export type RemoveRequirementInput = z.input<typeof removeRequirementInput>;

/** The paperclip note on one item (ADR-0052). Blank clears it. */
export const setWbsNoteInput = z.object({ id: itemId, note: noteText, rowVer: rowVerSchema });

export type SetWbsNoteInput = z.input<typeof setWbsNoteInput>;

/** The project's sticky note beside the chart (ADR-0052), saved against the project's RowVer. */
export const setPlanNoteInput = z.object({
  projectId: itemId,
  note: noteText,
  rowVer: rowVerSchema,
});

export type SetPlanNoteInput = z.input<typeof setPlanNoteInput>;

/** Module filter params (URL ⇄ usp_KeyDeliverable_List @Status/@Priority). */
export const keyDeliverableFiltersSchema = z.object({
  status: z.string().trim().max(255).optional(),
  priority: z.string().trim().max(255).optional(),
});

export type KeyDeliverableFilters = z.infer<typeof keyDeliverableFiltersSchema>;

/** Overdue = past deadline, not in a terminal status and not at 100 % (danger badge, both views). */
export function isOverdue(
  deadline: Date | null,
  status: string | null,
  now: Date = new Date(),
  percent: number | null = null,
): boolean {
  if (!deadline || (percent !== null && percent >= 100)) return false;
  if (status === "Completed" || status === "Cancelled") return false;
  return deadline.getTime() < now.getTime();
}

/** The orders usp_KeyDeliverable_List applies (ADR-0016); breakdown order by default (ADR-0027). */
export const KEY_DELIVERABLE_SORT: ListSort = {
  columns: ["Wbs", "StartDate", "Deadline", "Priority", "Status"],
  default: "Wbs",
};
