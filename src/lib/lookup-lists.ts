import { z } from "zod";
import { messages } from "./messages";

/**
 * Managed dropdown lists (ADR-0022): every dropdown vocabulary lives in
 * app.LookupList / app.LookupOption, seeded by migration 018 and edited by
 * Admins from the datasheet header ("Edit dropdown list: X", ADR-0023).
 * Records store the option's label as text — except
 * app.DailyActivity.ActivityStatusId, which stores the option id.
 *
 * This registry names every list the app reads; src/tests/lookup-lists.test.ts
 * keeps it equal to the lists the migrations seed (018, 021, 031, 049, 053, 054, 056, 057, 068)
 * and
 * to the rename cascade in dbo.usp_LookupList_Set.
 */
export const LOOKUP_LISTS = [
  "project.status",
  "project.priority",
  "project.phase",
  "project.risk-level",
  // The business case (migration 056, client updates 2026-11-03): a project is aligned to
  // several objectives at once, held as labels in app.ProjectObjectiveAlignment.
  "project.objective-alignment",
  // Financing (migration 068): where a purchase order or requisition stands.
  "project.po-requisition-status",
  "project.requisition-status",
  "stakeholder.communication-preference",
  "stakeholder.engagement-level",
  // The communication plan (migration 054, BL34): the client gave examples, not a closed set,
  // so Purpose and Frequency are managed lists from day one.
  "stakeholder.communication-purpose",
  "stakeholder.communication-frequency",
  "supplier.rating",
  "key-deliverable.status",
  "key-deliverable.priority",
  "question-answer.category",
  "question-answer.priority",
  "assumption-constraint.type",
  "assumption-constraint.impact",
  // Validated was a checkbox until migration 053 (ADR-0054, BL20): Yes and No are locked, since
  // the derived app.AssumptionConstraint.IsValidated reads them by name.
  "assumption-constraint.validated",
  "daily-activity.status",
  "daily-activity.contact-method",
  "daily-activity.task-type",
  "todo-item.status",
  "todo-item.priority",
  // A to-do's type (migration 125): fixed at four by migration 112, now Admin-editable.
  "todo-item.type",
  // Team titles (migration 021, ADR-0024): display only; access comes from the level + overrides.
  "project-assignee.title",
  // Parking lot status (migration 031): Active and Resolved are locked.
  "parking-lot-item.status",
  // Risks & issues (migration 049, ADR-0050): Risk/Issue are the two kinds of record the register
  // holds, and a new record starts Risk/Open; Closed mutes the row.
  "risk-issue.category",
  "risk-issue.status",
  "risk-issue.priority",
  "risk-issue.impact",
  "risk-issue.probability",
  // Formal issue control (migration 118): what kind of issue a record is, and how severe the
  // board judged it. No label is read by name, so all seven may be renamed or retired.
  "risk-issue.issue-type",
  "risk-issue.severity",
  // The decision log (migration 057, ADR-0055). A decision's impacted areas are a set, held as
  // labels in app.DecisionImpactedArea the way every other list-bound value is held.
  "decision.status",
  "decision.impacted-area",
  // Process steps (migration 075): held in the diagram document, so by option id.
  "bpmn.step-status",
] as const;

export type LookupListKey = (typeof LOOKUP_LISTS)[number];

/** Lists whose records store the option id rather than its label. */
export const ID_BOUND_LISTS: readonly LookupListKey[] = [
  "daily-activity.status",
  "bpmn.step-status",
];

/** Longest option label: the narrowest column a list is bound to (app.Project, NVARCHAR(50)). */
export const LOOKUP_LABEL_MAX = 50;

/**
 * The colours an option can carry (migration 020): palette keys mapped to
 * light/dark design tokens (globals.css --tone-*), never raw values. Must equal
 * CK_LookupOption_Color and the check in dbo.usp_LookupList_Set.
 */
export const OPTION_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "gray",
] as const;

export type OptionColor = (typeof OPTION_COLORS)[number];

export interface LookupOption {
  id: number;
  label: string;
  /** A label the code reads by name: it can be moved, not renamed or removed. */
  locked: boolean;
  /** Shown on the value's cells and badges (and rows, when the list tints rows). */
  color: OptionColor | null;
}

export interface LookupList {
  key: LookupListKey;
  /** app.LookupList.RowVer as read — sent back when saving (CONFLICT when stale). */
  rowVer: number;
  /** Datasheet rows take the colour of their value in this list. */
  tintRows: boolean;
  /** Live options in display order. */
  options: LookupOption[];
}

export type LookupLists = Partial<Record<LookupListKey, LookupList>>;

/** One row of dbo.usp_LookupList_GetOptions / _Set (an empty list is one row with NULL option columns). */
export const lookupOptionRowSchema = z.object({
  ListKey: z.enum(LOOKUP_LISTS),
  ListRowVer: z.coerce.number().int().nonnegative(),
  ListTintRows: z.boolean().default(false),
  LookupOptionId: z.number().int().nullable(),
  Label: z.string().nullable(),
  SortOrder: z.number().int().nullable(),
  IsLocked: z.boolean().nullable(),
  Color: z.enum(OPTION_COLORS).nullable().default(null),
});

export type LookupOptionRow = z.infer<typeof lookupOptionRowSchema>;

/** Groups proc rows (already ordered by list, then SortOrder) into lists. */
export function groupLookupRows(rows: readonly LookupOptionRow[]): LookupLists {
  const lists: LookupLists = {};
  for (const row of rows) {
    const list = (lists[row.ListKey] ??= {
      key: row.ListKey,
      rowVer: row.ListRowVer,
      tintRows: row.ListTintRows,
      options: [],
    });
    if (row.LookupOptionId !== null && row.Label !== null) {
      list.options.push({
        id: row.LookupOptionId,
        label: row.Label,
        locked: row.IsLocked === true,
        color: row.Color,
      });
    }
  }
  return lists;
}

/**
 * The colour of a record's value in a list: matched by option id for id-bound
 * lists, else by label. A retired value has no colour.
 */
export function optionColor(
  list: LookupList | undefined,
  value: string | null | undefined,
): OptionColor | null {
  if (!list || !value) return null;
  const byId = ID_BOUND_LISTS.includes(list.key);
  const option = list.options.find((o) => (byId ? String(o.id) === value : o.label === value));
  return option?.color ?? null;
}

/**
 * A select's value once its list was saved: the option it showed, found by id,
 * under its new label. Values of id-bound lists, options that were not renamed
 * and options that were removed come back unchanged.
 */
export function renamedValue(
  before: LookupList | undefined,
  after: LookupList | undefined,
  value: string,
): string {
  if (!before || !after || ID_BOUND_LISTS.includes(after.key)) return value;
  const shown = before.options.find((o) => o.label === value);
  return after.options.find((o) => o.id === shown?.id)?.label ?? value;
}

/** Saving one list from the editor: the whole list in display order (null id = new option). */
export const saveLookupListInput = z
  .object({
    listKey: z.enum(LOOKUP_LISTS),
    rowVer: z.coerce.number().int().nonnegative(),
    /** Whether rows take their value's colour; omitted = unchanged. */
    tintRows: z.boolean().optional(),
    options: z
      .array(
        z.object({
          id: z.number().int().positive().nullable(),
          label: z
            .string()
            .trim()
            .min(1, messages.lookupLists.labelRequired)
            .max(LOOKUP_LABEL_MAX, messages.lookupLists.labelTooLong(LOOKUP_LABEL_MAX)),
          color: z.enum(OPTION_COLORS).nullable().default(null),
        }),
      )
      .max(200),
  })
  .superRefine((input, ctx) => {
    const seen = new Set<string>();
    input.options.forEach((option, index) => {
      const key = option.label.toLocaleLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["options", index, "label"],
          message: messages.lookupLists.labelDuplicate,
        });
      }
      seen.add(key);
    });
  });

export type SaveLookupListInput = z.input<typeof saveLookupListInput>;

/**
 * A value bound to a label-stored list (repository inputs, filters). Only its
 * shape is checked here; the proc checks it against the live list
 * (dbo.usp_LookupList_AssertLabel), which also keeps a record's retired value.
 */
export const listValue = z.string().trim().max(LOOKUP_LABEL_MAX);

/** A form field bound to a label-stored list: FormData sends "" for "no choice" (→ null). */
export const listChoice = listValue.optional().transform((value) => value || null);

/**
 * A form field bound to a label-stored list that holds several values, as the
 * repeated `name[]` entries a chip picker submits: FormData gives one entry as a
 * string and several as an array. Nothing picked is the empty set, so a field
 * the form did show and the user emptied still reaches the proc as a set; a
 * field the form never sent is told apart by its own Set flag, not by this.
 */
export const listChoiceSet = z
  .union([listValue, z.array(listValue)])
  .optional()
  .transform((value) => {
    const values = value === undefined ? [] : Array.isArray(value) ? value : [value];
    return [...new Set(values.filter((label) => label.length > 0))];
  });

export interface ListChoice {
  value: string;
  label: string;
}

/**
 * What a list-bound select offers: the live options, plus the record's current
 * value when that option was retired or renamed away — so the field never shows
 * blank and saving an untouched record keeps its value. Id-bound lists use the
 * option id as the value.
 */
export function listChoices(
  list: LookupList | undefined,
  byId: boolean,
  current?: { value: string; label: string | null } | null,
): ListChoice[] {
  const choices = (list?.options ?? []).map((option) => ({
    value: byId ? String(option.id) : option.label,
    label: option.label,
  }));
  if (current?.value && !choices.some((choice) => choice.value === current.value)) {
    choices.push({ value: current.value, label: current.label ?? current.value });
  }
  return choices;
}
