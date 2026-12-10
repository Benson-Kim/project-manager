import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { formText, type FormValues } from "@/components/ui/data-view/datasheet";
import { datesInOrder, datesNotPast, datesWere, storedDates } from "@/lib/date-range";
import { toDateInput } from "@/lib/format";
import { LOCAL_WALL_CLOCK } from "@/lib/local-time";
import { listChoice } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { richTextSchema, RICH_TEXT_FIELD_MAX } from "@/lib/rich-text/schema";
import { PROJECT_OR_ACTIVITY, type TodoItemRow } from "./todo-item";
import { rowVerSchema } from "./todo-alert";

/**
 * TodoItem form contract: ONE schema shared by the client sheet
 * form (blur + submit validation over FormData strings) and the server actions.
 * FormData values are strings — coerced to typed values here.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

const dateInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || isCalendarDay(v), messages.todoItems.invalidDate)
  .transform((v) => (v ? new Date(v) : null));

const vocab = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (values as readonly string[]).includes(v), messages.errors.VALIDATION)
    .transform((v) => (v ? (v as T[number]) : null));

const todoItemFields = z.object({
  // FormData emits "" when no project is selected (global create).
  // Coerce it to null so the repo receives NULL rather than 0.
  projectId: z
    .union([z.literal(""), z.null()])
    .transform(() => null)
    .or(z.coerce.number().int().positive()),
  dailyActivityId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : null))
    .pipe(z.number().int().positive().nullable()),
  projectOrActivity: vocab(PROJECT_OR_ACTIVITY),
  todoItem: z.string().trim().min(1, messages.todoItems.todoItemRequired).max(255),
  startDate: dateInput,
  dueDate: dateInput,
  /** Who is doing it (migration 047): a typed name, not a stakeholder id. */
  assignee: optionalText(255),
  /** The person picked from the directory (ADR-0085); a typed name goes in `assignee`. */
  assigneePersonId: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === "" || v == null ? null : Number(v)))
    .pipe(z.number().int().positive().nullable()),
  todoType: z
    .enum(["Deliverable", "Milestone", "Approval", "Follow-up"])
    .or(z.literal(""))
    .optional()
    .transform((v) => (v ? v : null)),
  effortHours: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === "" || v == null ? null : Number(v)))
    .pipe(z.number().min(0).nullable()),
  predecessorTodoItemId: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => (v === "" || v == null ? null : Number(v)))
    .pipe(z.number().int().positive().nullable()),
  autoShiftOnSlip: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((v) => v === "on" || v === true),
  /** Managed lists (ADR-0022): the proc checks the value against the live options. */
  priority: listChoice,
  status: listChoice,
  notes: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  /** The user's wall clock, appended at submit and on every datasheet save; not a field. */
  localNow: z.string().regex(LOCAL_WALL_CLOCK).optional(),
});

const todoDatesInOrder = datesInOrder({
  start: "startDate",
  end: "dueDate",
  message: messages.errors.dateOrder(messages.todoItems.dueDate, messages.todoItems.startDate),
});
const todoDatesNotPast = datesNotPast(messages.todoItems.pastDate, "startDate", "dueDate");

function todoDates(value: Record<string, unknown>, ctx: z.RefinementCtx) {
  todoDatesInOrder(value, ctx);
  todoDatesNotPast(value, ctx);
}

export const todoItemFormSchema = todoItemFields.superRefine(todoDates);

export type TodoItemFormValues = z.output<typeof todoItemFormSchema>;

export const updateTodoItemFormSchema = todoItemFields
  .extend({
    todoItemId: z.coerce.number().int().positive(),
    rowVer: rowVerSchema,
    ...datesWere("startDate", "dueDate"),
  })
  .superRefine(todoDates);

export type UpdateTodoItemFormValues = z.output<typeof updateTodoItemFormSchema>;

/** A to-do as the update form's values — what a datasheet cell edit sends (ADR-0023). */
export function todoItemFormValues(row: TodoItemRow): FormValues {
  return {
    todoItemId: String(row.TodoItemId),
    rowVer: String(row.RowVer),
    projectId: formText(row.ProjectId),
    dailyActivityId: formText(row.DailyActivityId),
    projectOrActivity: formText(row.ProjectOrActivity),
    todoItem: formText(row.TodoItem),
    startDate: toDateInput(row.StartDate),
    dueDate: toDateInput(row.DueDate),
    ...storedDates({ startDate: row.StartDate, dueDate: row.DueDate }),
    priority: formText(row.Priority),
    status: formText(row.Status),
    assignee: formText(row.Assignee),
    assigneePersonId: formText(row.AssigneePersonId),
    todoType: formText(row.TodoType),
    effortHours: row.EffortHours == null ? "" : String(row.EffortHours),
    predecessorTodoItemId: formText(row.PredecessorTodoItemId),
    autoShiftOnSlip: row.AutoShiftOnSlip ? "on" : "",
    notes: formText(row.Notes),
  };
}
