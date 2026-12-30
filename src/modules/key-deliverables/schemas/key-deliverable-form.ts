import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import type { FormValues } from "@/components/ui/data-view/datasheet";
import { datesInOrder, datesWere, storedDates } from "@/lib/date-range";
import { toDateInput } from "@/lib/format";
import { listChoice } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { visibilityScopeSchema, type VisibilityScope } from "@/lib/visibility";
import {
  MAX_ITEM_NAME_LENGTH,
  percentCompleteSchema,
  plannedHoursSchema,
  type KeyDeliverableRow,
} from "./key-deliverable";

/**
 * Deliverable form contract: ONE schema shared by the client Sheet
 * form (blur + submit validation over FormData strings) and the server
 * actions. FormData values are strings — coerced here into the repository
 * input shape.
 *
 * Changes (migration 015):
 * - requestedDate: optional date input (same coercion as deadline).
 * - deadline: now labelled "Expected date" in the UI; column unchanged.
 * - assigneeIds: repeating hidden inputs named "assigneeIds[]" submit
 *   multiple stakeholder IDs; coerced to number[].
 *
 * Work breakdown (migration 032, ADR-0027): startDate is required (checklist
 * row 67) and the deadline may not come before it. Where the item sits in the
 * breakdown is the WBS editor's business, not this form's. No colour field: it
 * follows the status (ADR-0036).
 *
 * actualDate (migration 055) goes back on every save: usp_KeyDeliverable_Update writes the
 * column each time, so a form without it would blank a date set in the WBS editor.
 */
const dateInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || isCalendarDay(v), messages.keyDeliverables.invalidDate)
  .transform((v) => (v ? new Date(v) : null));

/** A required date: same coercion, but empty is an error. */
const requiredDateInput = z
  .string({ error: messages.keyDeliverables.startDateRequired })
  .trim()
  .min(1, messages.keyDeliverables.startDateRequired)
  .refine((v) => isCalendarDay(v), messages.keyDeliverables.invalidDate)
  .transform((v) => new Date(v));

/** Single "assigneeIds[]" entry — numeric string or empty, validated inside the schema. */
const assigneeIdEntry = z
  .string()
  .trim()
  .refine((v) => !v || /^\d+$/.test(v), messages.errors.VALIDATION)
  .transform((v) => (v ? Number(v) : null));

const keyDeliverableFields = z.object({
  projectId: z.coerce.number().int().positive(),
  keyRequirement: z
    .string()
    .trim()
    .min(1, messages.keyDeliverables.deliverableRequired)
    .max(MAX_ITEM_NAME_LENGTH),
  requestedDate: dateInput,
  startDate: requiredDateInput,
  deadline: dateInput,
  actualDate: dateInput,
  /** FormData submits repeating fields as string[]. May arrive as a single string too.
   *  Each entry is validated by assigneeIdEntry here so that a malformed value
   *  produces a safeParse failure rather than a thrown ZodError from inside a transform. */
  "assigneeIds[]": z.union([assigneeIdEntry, z.array(assigneeIdEntry)]).optional(),
  /** Managed lists (ADR-0022): the proc checks the value against the live options. */
  priority: listChoice,
  status: listChoice,
  visibilityScope: visibilityScopeSchema.optional(),
  /** Migration 131: absent keeps the stored value, blank clears it. Only an item without
   *  sub-items sends them; a parent's come from its sub-items. */
  percentComplete: percentCompleteSchema.optional(),
  plannedHours: plannedHoursSchema.optional(),
});

const deliverableDates = datesInOrder(
  {
    start: "requestedDate",
    end: "deadline",
    message: messages.errors.dateOrder(
      messages.keyDeliverables.deadline,
      messages.keyDeliverables.requestedDate,
    ),
  },
  {
    start: "startDate",
    end: "deadline",
    message: messages.errors.dateOrder(
      messages.keyDeliverables.deadline,
      messages.keyDeliverables.startDate,
    ),
  },
);

function toDeliverableInput(
  raw: Omit<z.output<typeof keyDeliverableFields>, "startDate"> & { startDate: Date | null },
) {
  const raw_ = raw["assigneeIds[]"];
  // After validation each entry is already number | null; flatten single → array.
  const entries: (number | null)[] = raw_ === undefined ? [] : Array.isArray(raw_) ? raw_ : [raw_];
  // Deduplicate before reaching the proc — a forged payload with repeated IDs
  // would otherwise cause a primary-key violation in the junction table.
  const assigneeIds = [...new Set(entries.filter((v): v is number => v !== null))];
  return {
    projectId: raw.projectId,
    keyRequirement: raw.keyRequirement,
    requestedDate: raw.requestedDate,
    startDate: raw.startDate,
    deadline: raw.deadline,
    actualDate: raw.actualDate,
    assigneeIds: assigneeIds.length > 0 ? assigneeIds : null,
    priority: raw.priority,
    status: raw.status,
    ...(raw.visibilityScope !== undefined ? { visibilityScope: raw.visibilityScope } : {}),
    ...(raw.percentComplete !== undefined ? { percentComplete: raw.percentComplete } : {}),
    ...(raw.plannedHours !== undefined ? { plannedHours: raw.plannedHours } : {}),
  };
}

export const keyDeliverableFormSchema = keyDeliverableFields
  .superRefine(deliverableDates)
  .transform(toDeliverableInput);

export type KeyDeliverableFormValues = z.output<typeof keyDeliverableFormSchema>;

/** An item that has no start keeps none: a parent's dates are not the form's to fill in. */
function startKept(
  values: { startDate: Date | null; startDateWas?: string },
  ctx: z.RefinementCtx,
) {
  if (values.startDate === null && values.startDateWas !== "") {
    ctx.addIssue({
      code: "custom",
      path: ["startDate"],
      message: messages.keyDeliverables.startDateRequired,
    });
  }
}

export const updateKeyDeliverableFormSchema = keyDeliverableFields
  .extend({ startDate: dateInput, ...datesWere("requestedDate", "startDate", "deadline") })
  .superRefine(startKept)
  .superRefine(deliverableDates)
  .transform(toDeliverableInput)
  .and(
    z.object({
      keyDeliverableId: z.coerce.number().int().positive(),
      rowVer: z.coerce.number().int().nonnegative(),
    }),
  );

export type UpdateKeyDeliverableFormValues = z.output<typeof updateKeyDeliverableFormSchema>;

/** A deliverable as the update form's values — what a datasheet cell edit sends (ADR-0023). */
export function deliverableFormValues(
  row: Omit<KeyDeliverableRow, "VisibilityScope"> & { VisibilityScope?: VisibilityScope },
): FormValues {
  return {
    keyDeliverableId: String(row.KeyDeliverableId),
    rowVer: String(row.RowVer),
    projectId: String(row.ProjectId ?? ""),
    keyRequirement: row.KeyRequirement ?? "",
    requestedDate: toDateInput(row.RequestedDate),
    startDate: toDateInput(row.StartDate),
    deadline: toDateInput(row.Deadline),
    actualDate: toDateInput(row.ActualDate),
    ...storedDates({
      requestedDate: row.RequestedDate,
      startDate: row.StartDate,
      deadline: row.Deadline,
    }),
    "assigneeIds[]": row.Assignees.map((a) => String(a.id)),
    priority: row.Priority ?? "",
    status: row.Status ?? "",
    visibilityScope: row.VisibilityScope ?? "Shared",
    ...(row.HasChildren
      ? {}
      : {
          percentComplete: numberValue(row.PercentComplete),
          plannedHours: numberValue(row.PlannedHours),
        }),
  };
}

function numberValue(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}
