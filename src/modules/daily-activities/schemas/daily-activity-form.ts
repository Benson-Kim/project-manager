import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { formText, type FormValues } from "@/components/ui/data-view/datasheet";
import { datesInOrder, datesWere, storedDates } from "@/lib/date-range";
import { toDateInput } from "@/lib/format";
import { listChoice } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { richTextSchema, RICH_TEXT_FIELD_MAX } from "@/lib/rich-text/schema";
import {
  optionalPersonId,
  personCell,
  personFormValues,
} from "@/modules/people/schemas/person-ref";
import { MAX_HOURLY_RATE, MAX_TIME_SPENT, type DailyActivityRow } from "./daily-activity";

/**
 * Daily Activity form contract ): ONE schema shared by the client
 * sheet form (blur + submit validation over FormData strings) and the server
 * actions. FormData values are strings — coerced to typed values here.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

const optionalLongText = () =>
  z
    .string()
    .trim()
    .max(10_000)
    .optional()
    .transform((v) => (v ? v : null));

const dateInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || isCalendarDay(v), messages.dailyActivities.invalidDate)
  .transform((v) => (v ? new Date(v) : null));

const intInput = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => !v || (!Number.isNaN(Number(v)) && Number(v) >= min && Number(v) <= max),
      message,
    )
    .transform((v) => (v ? Number(v) : null));

/** Hours or a rate as typed: blank, or a number from 0 to `max` with at most two decimals. */
const hundredthsInput = (max: number, message: string) =>
  z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= max), message)
    .transform((v) => (v ? Number(v) : null));

const linkInput = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : null))
  .pipe(z.number().int().positive().nullable());

/** A checkbox sends "on"; a switch "true" or "false". */
const checkboxInput = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "true" || v === "1");

const T = messages.financialControl.time;

const dailyActivityFields = z.object({
  // FormData emits "" or "0" when no project is selected (global create).
  // Coerce both to null so the repo receives NULL rather than 0.
  projectId: z
    .union([z.literal(""), z.literal("0"), z.null()])
    .transform(() => null)
    .or(z.coerce.number().int().positive()),
  activityStatusId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? Number(v) : null))
    .pipe(z.number().int().positive().nullable()),
  requester: optionalText(255),
  requesterPersonId: optionalPersonId,
  task: optionalLongText(),
  myActivity: optionalLongText(),
  activityDate: dateInput,
  comments: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  requestDate: dateInput,
  completeDate: dateInput,
  /** Managed lists (ADR-0022): the proc checks the value against the live options. */
  contactMethod: listChoice,
  timeSpent: hundredthsInput(MAX_TIME_SPENT, T.invalidHours),
  assignedTo: optionalText(255),
  assignedToPersonId: optionalPersonId,
  taskType: listChoice,
  progress: intInput(0, 100, messages.dailyActivities.invalidNumber),
  keyDeliverableId: linkInput,
  boardCardId: linkInput,
  financialLineId: linkInput,
  isBillable: checkboxInput,
  hourlyRateSnapshot: hundredthsInput(MAX_HOURLY_RATE, T.invalidRate),
});

const activityDates = datesInOrder({
  start: "requestDate",
  end: "completeDate",
  message: messages.errors.dateOrder(
    messages.dailyActivities.completeDate,
    messages.dailyActivities.requestDate,
  ),
});

export const dailyActivityFormSchema = dailyActivityFields.superRefine(activityDates);

export type DailyActivityFormValues = z.output<typeof dailyActivityFormSchema>;

export const updateDailyActivityFormSchema = dailyActivityFields
  .extend({
    dailyActivityId: z.coerce.number().int().positive(),
    rowVer: z.coerce.number().int().nonnegative(),
    ...datesWere("requestDate", "completeDate"),
  })
  .superRefine(activityDates);

export type UpdateDailyActivityFormValues = z.output<typeof updateDailyActivityFormSchema>;

/** Hours or a rate as the form shows it: no trailing zeros, so 1.50 reads 1.5 and 2.00 reads 2. */
function formHundredths(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Who asked, as an activity shows it and the list's Requester cell edits it: a person, or a typed name. */
export const DAILY_ACTIVITY_REQUESTER = personCell<DailyActivityRow>({
  field: "requester",
  personField: "requesterPersonId",
  personId: (row) => row.RequesterPersonId,
  personName: (row) => row.RequesterPersonName,
  text: (row) => row.Requester,
});

/** An activity as the update form's values — what a datasheet cell edit sends (ADR-0023). */
export function dailyActivityFormValues(row: DailyActivityRow): FormValues {
  const requester = personFormValues(row.RequesterPersonId, formText(row.Requester));
  const assignedTo = personFormValues(row.AssignedToPersonId, formText(row.AssignedTo));
  return {
    dailyActivityId: String(row.DailyActivityId),
    rowVer: String(row.RowVer),
    projectId: formText(row.ProjectId),
    activityStatusId: formText(row.ActivityStatusId),
    requester: requester.text,
    requesterPersonId: requester.personId,
    task: formText(row.Task),
    myActivity: formText(row.MyActivity),
    activityDate: toDateInput(row.ActivityDate),
    comments: formText(row.Comments),
    requestDate: toDateInput(row.RequestDate),
    completeDate: toDateInput(row.CompleteDate),
    ...storedDates({ requestDate: row.RequestDate, completeDate: row.CompleteDate }),
    contactMethod: formText(row.ContactMethod),
    timeSpent: row.TimeSpent === null ? "" : formHundredths(row.TimeSpent),
    assignedTo: assignedTo.text,
    assignedToPersonId: assignedTo.personId,
    taskType: formText(row.TaskType),
    progress: formText(row.Progress),
    keyDeliverableId: formText(row.KeyDeliverableId),
    boardCardId: formText(row.BoardCardId),
    financialLineId: formText(row.FinancialLineId),
    isBillable: row.IsBillable ? "on" : "",
    hourlyRateSnapshot:
      row.HourlyRateSnapshot === null ? "" : formHundredths(row.HourlyRateSnapshot),
  };
}
