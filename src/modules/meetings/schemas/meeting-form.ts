import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { formText, type FormValues } from "@/components/ui/data-view/datasheet";
import { toDateInput } from "@/lib/format";
import { messages } from "@/lib/messages";
import { guestKey } from "./participant-roster";
import { GOVERNANCE_LOG_KINDS, governanceLogKindSchema } from "../governance-logs";
import {
  MINUTES_SECTION_BODY_MAX,
  MINUTES_SECTION_TITLE_MAX,
  minutesSectionKeySchema,
} from "../minutes-sections";
import { richTextSchema } from "@/lib/rich-text/schema";
import { visibilityScopeSchema, type VisibilityScope } from "@/lib/visibility";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import {
  DEFAULT_ACTION_STATUS,
  ON_HOLD_REASON_MAX,
  actionStatusSchema,
  type ActionStatus,
  type MeetingRow,
  meetingFormatSchema,
} from "./meeting";

/**
 * Meeting form contracts (ADR-0009, ADR-0028): ONE schema per form, shared by
 * the browser (blur + submit validation over FormData strings) and the Server
 * Actions. Rich-text fields sanitise on the server (ADR-0025).
 */

const M = messages.meetings;

/** Sanitised HTML limit for the rich-text fields (stored as NVARCHAR(MAX)). */
export const MEETING_RICH_TEXT_MAX = 50_000;
/** Plain-text limit for agenda items and actions (stored as NVARCHAR(MAX)). */
export const MEETING_TEXT_MAX = 4000;
/** Most entries one reorder or participant save may carry (the procs' limits). */
export const MEETING_REORDER_MAX = 500;
export const MEETING_PARTICIPANTS_MAX = 1000;
/** Most carried-over actions one workspace read answers with (ADR-0043). */
export const MEETING_CARRY_OVER_MAX = 500;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const id = z.coerce.number().int().positive();

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (v == null || String(v).trim() === "" ? null : String(v).trim()),
    z.string().max(max).nullable(),
  );

const dateInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || isCalendarDay(v), messages.errors.VALIDATION)
  .transform((v) => (v ? new Date(v) : null));

/** "HH:mm" from <input type="time">; empty is no time. */
const timeInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || TIME.test(v), M.invalidTime)
  .transform((v) => (v ? v : null));

const headerFields = {
  subject: z.string({ error: M.titleRequired }).trim().min(1, M.titleRequired).max(255),
  objective: richTextSchema({ max: MEETING_RICH_TEXT_MAX }),
  dateReceived: dateInput,
  description: richTextSchema({ max: MEETING_RICH_TEXT_MAX }),
  location: optionalText(255),
  startDate: dateInput,
  startTime: timeInput,
  endTime: timeInput,
  conclusion: richTextSchema({ max: MEETING_RICH_TEXT_MAX }),
  nextMeeting: dateInput,
  meetingFormat: z.preprocess(
    (v) => (v === "" || v == null ? null : v),
    meetingFormatSchema.nullable(),
  ),
  meetingLink: optionalText(500),
  nextMeetingLink: optionalText(500),
  visibilityScope: visibilityScopeSchema.optional(),
};

/** An end earlier than the start is the next day's; only equal times are refused (on endTime). */
function timesDiffer(
  value: { startTime: string | null; endTime: string | null },
  ctx: z.RefinementCtx,
) {
  const { startTime, endTime } = value;
  if (!startTime || !endTime || !TIME.test(startTime) || !TIME.test(endTime)) return;
  if (endTime === startTime) {
    ctx.addIssue({ code: "custom", path: ["endTime"], message: M.endIsStart });
  }
}

/** A meeting with its header filled in (the datasheet's new row). */
export const meetingFormSchema = z
  .object({ projectId: id, ...headerFields })
  .superRefine(timesDiffer);
export type MeetingFormValues = z.output<typeof meetingFormSchema>;

/**
 * The workspace header and every datasheet cell edit (ADR-0023). No project:
 * a meeting never moves, and a project-less legacy meeting stays editable.
 */
export const updateMeetingFormSchema = z
  .object({ ...headerFields, meetingId: id, rowVer: rowVerSchema })
  .superRefine(timesDiffer);
export type UpdateMeetingFormValues = z.output<typeof updateMeetingFormSchema>;

/** "New meeting": an empty draft the workspace then fills in (checklist row 53). */
export const createMeetingDraftSchema = z.object({ projectId: id });
export type CreateMeetingDraftValues = z.output<typeof createMeetingDraftSchema>;

export const deleteMeetingSchema = z.object({ meetingId: id, rowVer: rowVerSchema });

/**
 * A meeting as the update form's values: what a datasheet cell edit sends.
 * Access saved "no time" as 00:00, so a 00:00–00:00 pair reads as no times.
 */
export function meetingFormValues(
  row: Omit<MeetingRow, "VisibilityScope"> & { VisibilityScope?: VisibilityScope },
): FormValues {
  const noTimes = row.StartTime === "00:00" && row.EndTime === "00:00";
  return {
    meetingId: String(row.MeetingId),
    rowVer: String(row.RowVer),
    subject: formText(row.Subject),
    objective: formText(row.Objective),
    dateReceived: toDateInput(row.DateReceived),
    description: formText(row.Description),
    location: formText(row.Location),
    startDate: toDateInput(row.StartDate),
    startTime: noTimes ? "" : formText(row.StartTime),
    endTime: noTimes ? "" : formText(row.EndTime),
    conclusion: formText(row.Conclusion),
    nextMeeting: toDateInput(row.NextMeeting),
    meetingFormat: row.MeetingFormat ?? "",
    meetingLink: formText(row.MeetingLink),
    nextMeetingLink: formText(row.NextMeetingLink),
    visibilityScope: row.VisibilityScope ?? "Shared",
  };
}

/**
 * Changes only when the meeting's saved values change, not its row version, so
 * an agenda or attendee save elsewhere on the page keeps the form's edits.
 */
export function meetingFormKey(row: MeetingRow): string {
  const values = meetingFormValues(row);
  delete values.rowVer;
  return JSON.stringify(values);
}

// ── Minutes: agenda → discussion points → action items ───────────────────────

const plainText = (required: string) =>
  z.string({ error: required }).trim().min(1, required).max(MEETING_TEXT_MAX);

export const createAgendaItemSchema = z.object({
  meetingId: id,
  agendaItem: plainText(M.agendaItemRequired),
});
export const updateAgendaItemSchema = z.object({
  meetingAgendaItemId: id,
  rowVer: rowVerSchema,
  agendaItem: plainText(M.agendaItemRequired),
});
export const deleteAgendaItemSchema = z.object({ meetingAgendaItemId: id, rowVer: rowVerSchema });

export const createDiscussionPointSchema = z.object({
  agendaItemId: id,
  discussionPoint: richTextSchema({
    max: MEETING_RICH_TEXT_MAX,
    required: M.discussionPointRequired,
  }),
});
export const updateDiscussionPointSchema = z.object({
  meetingDiscussionPointId: id,
  rowVer: rowVerSchema,
  discussionPoint: richTextSchema({
    max: MEETING_RICH_TEXT_MAX,
    required: M.discussionPointRequired,
  }),
});
export const deleteDiscussionPointSchema = z.object({
  meetingDiscussionPointId: id,
  rowVer: rowVerSchema,
});

const optionalId = z.preprocess(
  (v) => (v === "" || v == null ? null : v),
  z.coerce.number().int().positive().nullable(),
);

const actionFields = {
  action: plainText(M.actionRequired),
  /** Person responsible (checklist row 13): a stakeholder of the meeting's project. */
  assignedToStakeholderId: optionalId,
  /**
   * ...or a name typed in, for someone with no stakeholder row — a guest, or
   * somebody outside the organisation. The two are exclusive:
   * the picker submits one or the other, and CK_MeetingActionItem_OneAssignee is what actually holds the rule.
   */
  assigneeOther: optionalText(255),
  /** The person picked for that name; the proc matches the name when none was picked. */
  assigneePersonId: optionalId,
  dueDate: dateInput,
  /** ADR-0043; an empty field (a form from before the status existed) is the default. */
  status: z.preprocess(
    (v) => (v === "" || v == null ? DEFAULT_ACTION_STATUS : v),
    actionStatusSchema,
  ),
  /**
   * ADR-0044. The field is in the form whatever the status is, because the
   * status select is in the same form and may have just been changed; what the
   * writer typed for a status that is no longer the hold is dropped here, so the
   * proc is never sent the pair it refuses.
   */
  onHoldReason: optionalText(ON_HOLD_REASON_MAX),
};

/**
 * A reason belongs to a hold: a form that sends one with another status has it
 * dropped rather than refused, because the status select and the reason box sit
 * side by side and the last thing the writer touched is the status. The procs and
 * CK_MeetingActionItem_OnHoldReason refuse the pair, so this is what keeps a
 * legitimate form from ever producing it.
 */
function heldReasonOnly<T extends { status: ActionStatus; onHoldReason: string | null }>(
  value: T,
): T {
  return value.status === "on-hold" ? value : { ...value, onHoldReason: null };
}

/**
 * The parent is a discussion point, else an agenda item; the proc derives the
 * rest. An action raised at the foot of the minutes has no topic above it, so
 * it names the meeting instead and hangs directly off it.
 */
export const createActionItemSchema = z
  .object({
    discussionPointId: optionalId,
    agendaItemId: optionalId,
    meetingId: optionalId,
    ...actionFields,
  })
  .superRefine((value, ctx) => {
    if (value.discussionPointId == null && value.agendaItemId == null && value.meetingId == null) {
      ctx.addIssue({ code: "custom", path: ["agendaItemId"], message: M.actionParentRequired });
    }
  })
  .transform(heldReasonOnly);
export const updateActionItemSchema = z
  .object({
    meetingActionItemId: id,
    rowVer: rowVerSchema,
    ...actionFields,
  })
  .transform(heldReasonOnly);
export const deleteActionItemSchema = z.object({ meetingActionItemId: id, rowVer: rowVerSchema });

/**
 * Ticking an action off, from its own form or from a later meeting's
 * carried-over list (ADR-0043). It carries the status and nothing else, so a
 * reader who never saw the action's text cannot overwrite it.
 */
export const setActionItemStatusSchema = z
  .object({
    meetingActionItemId: id,
    rowVer: rowVerSchema,
    status: actionStatusSchema,
    /** ADR-0044: why it is being put on hold; dropped for any other status. */
    onHoldReason: optionalText(ON_HOLD_REASON_MAX),
  })
  .transform(heldReasonOnly);

// ── Action follow-ups (the one-to-many under an action item, ADR-0043) ───────

const followUpFields = {
  followUp: plainText(M.followUpRequired),
  /** The person assigned: a stakeholder of the meeting's project, as for an action. */
  assignedToStakeholderId: optionalId,
  followUpDate: dateInput,
  dueDate: dateInput,
};

export const createFollowUpSchema = z.object({ meetingActionItemId: id, ...followUpFields });
export const updateFollowUpSchema = z.object({
  meetingActionFollowUpId: id,
  rowVer: rowVerSchema,
  ...followUpFields,
});
export const deleteFollowUpSchema = z.object({
  meetingActionFollowUpId: id,
  rowVer: rowVerSchema,
});

/** A new order: every sibling once, at the RowVer the client read. */
const orderSchema = z
  .array(z.object({ id, rowVer: rowVerSchema }))
  .max(MEETING_REORDER_MAX)
  .refine(
    (items) => new Set(items.map((i) => i.id)).size === items.length,
    messages.errors.VALIDATION,
  );

export const reorderAgendaSchema = z.object({ meetingId: id, order: orderSchema });
export const reorderDiscussionPointsSchema = z.object({ agendaItemId: id, order: orderSchema });
export const reorderFollowUpsSchema = z.object({ meetingActionItemId: id, order: orderSchema });
export const reorderActionItemsSchema = z
  .object({ discussionPointId: optionalId, agendaItemId: optionalId, order: orderSchema })
  .superRefine((value, ctx) => {
    if ((value.discussionPointId == null) === (value.agendaItemId == null)) {
      ctx.addIssue({ code: "custom", path: ["agendaItemId"], message: M.actionParentRequired });
    }
  });

// ── Participants ─────────────────────────────────────────────────────────────

const guestText = z.string().trim().max(255, messages.errors.VALIDATION);

/** One person in the panel's save: a stakeholder of the project, or a guest named in full. */
const participantItemSchema = z.union([
  z.object({ stakeholderId: id, isApology: z.boolean(), isChair: z.boolean().default(false) }),
  z.object({
    guestName: guestText.min(1, messages.meetings.guestProblem.empty),
    guestOrganization: guestText.nullish().transform((value) => value || null),
    guestPersonId: id.optional(),
    carriedOver: z.boolean().optional(),
    isApology: z.boolean(),
    isChair: z.boolean().default(false),
  }),
]);

/**
 * The participant panel: who attended and who sent apologies; everyone else is
 * not invited. A stakeholder is listed once by id, a guest once by name.
 */
export const setParticipantsSchema = z.object({
  meetingId: id,
  stamp: rowVerSchema,
  participants: z
    .array(participantItemSchema)
    .max(MEETING_PARTICIPANTS_MAX)
    .refine((items) => {
      const stakeholders = items.flatMap((item) =>
        "stakeholderId" in item ? [item.stakeholderId] : [],
      );
      const guests = items.flatMap((item) =>
        "guestName" in item ? [guestKey(item.guestName)] : [],
      );
      return (
        new Set(stakeholders).size === stakeholders.length && new Set(guests).size === guests.length
      );
    }, messages.errors.VALIDATION),
});

export type CreateAgendaItemValues = z.output<typeof createAgendaItemSchema>;
export type UpdateAgendaItemValues = z.output<typeof updateAgendaItemSchema>;
export type CreateDiscussionPointValues = z.output<typeof createDiscussionPointSchema>;
const DECISION_TITLE_MAX = 255;

export const logDiscussionPointDecisionSchema = z.object({
  meetingDiscussionPointId: id,
  rowVer: rowVerSchema,
  title: z.string().trim().min(1).max(DECISION_TITLE_MAX),
});

/** A decision's title from the point's plain text, cut to fit; `fallback` when the point has no text. */
export function decisionTitle(plainText: string, fallback: string): string {
  return plainText.trim().slice(0, DECISION_TITLE_MAX).trim() || fallback;
}

export type LogDiscussionPointDecisionValues = z.output<typeof logDiscussionPointDecisionSchema>;

export const logDiscussionPointAssumptionSchema = z.object({
  meetingDiscussionPointId: id,
  rowVer: rowVerSchema,
});
export type LogDiscussionPointAssumptionValues = z.output<
  typeof logDiscussionPointAssumptionSchema
>;

/** The logs an action item is recorded in; `title` names the records a newly ticked log creates. */
export const setActionLogLinksSchema = z.object({
  meetingActionItemId: id,
  rowVer: rowVerSchema,
  kinds: z
    .array(governanceLogKindSchema)
    .max(GOVERNANCE_LOG_KINDS.length)
    .transform((kinds) => [...new Set(kinds)]),
  title: z.string().trim().min(1).max(DECISION_TITLE_MAX),
});
export type SetActionLogLinksValues = z.output<typeof setActionLogLinksSchema>;
export type UpdateDiscussionPointValues = z.output<typeof updateDiscussionPointSchema>;
export type CreateActionItemValues = z.output<typeof createActionItemSchema>;
export type UpdateActionItemValues = z.output<typeof updateActionItemSchema>;
export type SetActionItemStatusValues = z.output<typeof setActionItemStatusSchema>;
export type CreateFollowUpValues = z.output<typeof createFollowUpSchema>;
export type UpdateFollowUpValues = z.output<typeof updateFollowUpSchema>;
export type ReorderAgendaValues = z.output<typeof reorderAgendaSchema>;
export type ReorderDiscussionPointsValues = z.output<typeof reorderDiscussionPointsSchema>;
export type ReorderActionItemsValues = z.output<typeof reorderActionItemsSchema>;
export type ReorderFollowUpsValues = z.output<typeof reorderFollowUpsSchema>;
export type SetParticipantsValues = z.output<typeof setParticipantsSchema>;

/** A built-in section's new title, or a box a user added (migration 087); no id adds one. */
const blankAsNull = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" || value === undefined ? null : value), schema.nullable());

export const saveMinutesSectionSchema = z.object({
  meetingId: id,
  meetingMinutesSectionId: blankAsNull(id),
  sectionKey: blankAsNull(minutesSectionKeySchema),
  title: z.string().trim().min(1, M.sectionTitleRequired).max(MINUTES_SECTION_TITLE_MAX),
  body: richTextSchema({ max: MINUTES_SECTION_BODY_MAX }),
  rowVer: blankAsNull(rowVerSchema),
});
export const deleteMinutesSectionSchema = z.object({
  meetingMinutesSectionId: id,
  rowVer: rowVerSchema,
});
export type SaveMinutesSectionValues = z.output<typeof saveMinutesSectionSchema>;
export type DeleteMinutesSectionValues = z.output<typeof deleteMinutesSectionSchema>;

/** The full set of WBS tasks an action is about (migration 085). */
export const setActionWbsLinksSchema = z.object({
  meetingActionItemId: id,
  rowVer: rowVerSchema,
  keyDeliverableIds: z
    .array(id)
    .max(500)
    .transform((ids) => [...new Set(ids)]),
});
export type SetActionWbsLinksValues = z.output<typeof setActionWbsLinksSchema>;
