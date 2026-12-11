"use server";

import { MAX_SNOOZE_MINUTES } from "../reminder-draft";
import { z } from "zod";
import { action } from "@/lib/action";
import { auth } from "@/lib/auth/provider";
import { getPushConfig } from "@/lib/push/config";
import { messages } from "@/lib/messages";
import { setDueSoonDays } from "@/lib/repositories/user-preference";
import {
  buildTodoFromBoardCard,
  buildTodoFromDailyActivity,
  createTodoItem,
  deleteTodoItem,
  getDueAlerts,
  getTodoItemById,
  reorderTodoItem,
  updateTodoItem,
} from "../repository/todo-items";
import {
  createTodoAlert,
  deleteTodoAlert,
  dismissTodoAlert,
  snoozeTodoAlert,
  updateTodoAlert,
} from "../repository/todo-alerts";
import { upsertAlertSubscription } from "../repository/alert-subscriptions";
import {
  clearTodoRecurrence,
  setTodoOccurrence,
  setTodoRecurrence,
} from "../repository/todo-recurrence";
import {
  clearTodoRecurrenceInput,
  setTodoOccurrenceInput,
  setTodoRecurrenceInput,
} from "../schemas/todo-recurrence";
import {
  createPlannerEntry,
  listTodoSchedule,
  renameTodoItem,
  scheduleTodoItem,
  unscheduleTodoItem,
} from "../repository/todo-schedule";
import { assertPastDatesAreStored, assertPastSlotIsStored } from "../stored-dates";
import { findConflict, scheduleConflictInput } from "../schemas/calendar-slot";
import {
  createPlannerEntryInput,
  renameTodoItemInput,
  scheduleTodoItemInput,
  unscheduleTodoItemInput,
} from "../schemas/todo-schedule";
import {
  todoItemFormSchema,
  todoItemFormValues,
  updateTodoItemFormSchema,
} from "../schemas/todo-item-form";
import { localWallClock } from "@/lib/local-time";
import { todoAlertFormSchema, updateTodoAlertFormSchema } from "../schemas/todo-alert-form";
import { pushSubscriptionInput } from "../schemas/alert-subscription";
import { deleteTodoItemInput, dueSoonDaysInput, reorderTodoItemInput } from "../schemas/todo-item";
import { deleteTodoAlertInput, rowVerSchema } from "../schemas/todo-alert";

/** A locked label of todo-item.status (migration 018): the alert procs read it by name. */
const COMPLETED = "Completed";

/**
 * Create a to-do item (RBAC todo-items:create — project level checked in-proc, ADR-0021; audited in-proc).
 * The page is dynamic (session cookie) — router.refresh() in the sheet, no
 * static path to revalidate.
 */
export const createTodoItemAction = action({
  name: "todo-items.create",
  schema: todoItemFormSchema,
  permission: "todo-items:create",
  handler: (input, ctx) => createTodoItem(input, ctx.session.userId),
});

/** A to-do with an alert on a dated Kanban card's due day; a card keeps one, returned again. */
export const buildTodoFromBoardCardAction = action({
  name: "todo-items.buildFromBoardCard",
  schema: z.object({ boardCardId: z.number().int().positive() }),
  permission: "todo-items:create",
  handler: (input, ctx) => buildTodoFromBoardCard(input.boardCardId, ctx.session.userId),
});

/** Update a to-do item (RBAC todo-items:update — project level checked in-proc, ADR-0021; CONFLICT on stale RowVer). */
export const updateTodoItemAction = action({
  name: "todo-items.update",
  schema: updateTodoItemFormSchema,
  permission: "todo-items:update",
  handler: async (input, ctx) => {
    await assertPastDatesAreStored(input, ctx.session.userId);
    return updateTodoItem(input, ctx.session.userId);
  },
});

/**
 * Mark a to-do Completed from the alert triage panel, which holds only its id and RowVer. The
 * rest of the row is read back and sent unchanged through the same update proc as the sheet, so
 * the access rule and the RowVer check are the proc's own (CONFLICT when it changed meanwhile).
 */
export const completeTodoItemAction = action({
  name: "todo-items.complete",
  schema: z.object({
    todoItemId: z.number().int().positive(),
    rowVer: rowVerSchema,
    localNow: z.string().max(19).optional(),
  }),
  permission: "todo-items:update",
  handler: async (input, ctx) => {
    const row = await getTodoItemById(input.todoItemId, ctx.session.userId);
    const form = updateTodoItemFormSchema.parse({
      ...todoItemFormValues(row),
      rowVer: String(input.rowVer),
      status: COMPLETED,
      localNow: input.localNow ?? localWallClock(),
    });
    return updateTodoItem(form, ctx.session.userId);
  },
});

/** Soft-delete a to-do item (RBAC todo-items:delete — project level checked in-proc, ADR-0021; audited in-proc). */
export const deleteTodoItemAction = action({
  name: "todo-items.delete",
  schema: deleteTodoItemInput,
  permission: "todo-items:delete",
  handler: async (input, ctx) => {
    await deleteTodoItem(input.todoItemId, input.rowVer, ctx.session.userId);
    return { todoItemId: input.todoItemId };
  },
});

/**
 * Reorder a to-do item (req 13.2 — line items orderable in any order).
 * RBAC: todo-items:update — same level as an edit (Contributor).
 * The proc bumps SortKey on adjacent items and audits the move in-transaction.
 */
export const reorderTodoItemAction = action({
  name: "todo-items.reorder",
  schema: reorderTodoItemInput,
  permission: "todo-items:update",
  handler: (input, ctx) => reorderTodoItem(input, ctx.session.userId),
});

/**
 * Set how a to-do repeats (RBAC todo-items:update — project level checked in-proc, ADR-0021;
 * CONFLICT on the series' stale RowVer). A pattern change deletes future occurrence rows.
 */
export const setTodoRecurrenceAction = action({
  name: "todo-items.setRecurrence",
  schema: setTodoRecurrenceInput,
  permission: "todo-items:update",
  handler: (input, ctx) => setTodoRecurrence(input, ctx.session.userId),
});

/** Stop a to-do repeating (RBAC todo-items:update); its occurrence rows go with the rule. */
export const clearTodoRecurrenceAction = action({
  name: "todo-items.clearRecurrence",
  schema: clearTodoRecurrenceInput,
  permission: "todo-items:update",
  handler: (input, ctx) => clearTodoRecurrence(input, ctx.session.userId),
});

/** Mark, move or skip one occurrence of a series (RBAC todo-items:update). */
export const setTodoOccurrenceAction = action({
  name: "todo-items.setOccurrence",
  schema: setTodoOccurrenceInput,
  permission: "todo-items:update",
  handler: (input, ctx) => setTodoOccurrence(input, ctx.session.userId),
});

/**
 * Create a todo alert (RBAC todo-alerts:create — project level checked in-proc,
 * ADR-0021; audited in-proc).
 */
export const createTodoAlertAction = action({
  name: "todo-alerts.create",
  schema: todoAlertFormSchema,
  permission: "todo-alerts:create",
  handler: (input, ctx) => createTodoAlert(input, ctx.session.userId),
});

/** Update a todo alert (RBAC todo-alerts:update — project level checked in-proc). */
export const updateTodoAlertAction = action({
  name: "todo-alerts.update",
  schema: updateTodoAlertFormSchema,
  permission: "todo-alerts:update",
  handler: (input, ctx) => updateTodoAlert(input, ctx.session.userId),
});

/** Soft-delete a todo alert (RBAC todo-alerts:delete). */
export const deleteTodoAlertAction = action({
  name: "todo-alerts.delete",
  schema: deleteTodoAlertInput,
  permission: "todo-alerts:delete",
  handler: async (input, ctx) => {
    await deleteTodoAlert(input.todoAlertId, input.rowVer, ctx.session.userId);
    return { todoAlertId: input.todoAlertId };
  },
});

/**
 * Snooze a todo alert (RBAC todo-alerts:update; increments SnoozeCount; pushes AlertDay/Time forward).
 */
export const snoozeTodoAlertAction = action({
  name: "todo-alerts.snooze",
  schema: z.object({
    todoAlertId: z.coerce.number().int().positive(),
    // Up to 30 days: the popover offers tomorrow, next Monday and a custom span (reminder-draft).
    snoozeMinutes: z.coerce.number().int().min(1).max(MAX_SNOOZE_MINUTES),
    rowVer: rowVerSchema,
    localNow: z.string().max(19).optional(),
  }),
  permission: "todo-alerts:update",
  handler: (input, ctx) => snoozeTodoAlert(input, ctx.session.userId),
});

/**
 * Dismiss a todo alert (RBAC todo-alerts:update; sets IsDismissed = true permanently).
 */
export const dismissTodoAlertAction = action({
  name: "todo-alerts.dismiss",
  schema: z.object({
    todoAlertId: z.coerce.number().int().positive(),
    rowVer: rowVerSchema,
  }),
  permission: "todo-alerts:update",
  handler: (input, ctx) => dismissTodoAlert(input, ctx.session.userId),
});

/**
 * Build a TodoItem from a DailyActivity row (req 13.1 — "built from daily activity list").
 * RBAC: todo-items:create; Contributor on the activity's project. The proc enforces DUPLICATE prevention server-side.
 */
export const buildTodoFromDailyActivityAction = action({
  name: "todo-items.buildFromDailyActivity",
  schema: z.object({
    dailyActivityId: z.coerce.number().int().positive(),
  }),
  permission: "todo-items:create",
  handler: (input, ctx) => buildTodoFromDailyActivity(input.dailyActivityId, ctx.session.userId),
});

/**
 * Poll for alerts that are due right now (AlertDay = today UTC, AlertTime <=
 * current UTC time). Called every 60 s by useAlertPoller on the client.
 * Returns a plain array — not wrapped in ActionResult — so the poller can
 * call it directly without the action() overhead (it's a read, not a mutation).
 */
export async function pollDueAlertsAction(): Promise<
  Array<{ todoAlertId: number; todoItemId: number; title: string; rowVer: number }>
> {
  const session = await auth.getSession();
  if (!session) return [];
  const rows = await getDueAlerts(session.userId).catch(() => []);
  return rows.map((r) => ({
    todoAlertId: r.TodoAlertId,
    todoItemId: r.TodoItemId,
    title: r.TodoItem ?? messages.app.untitled,
    rowVer: r.RowVer,
  }));
}

/**
 * Register or refresh a Web Push subscription for the current user.
 * RBAC: todo-alerts:create — every signed-in account (ADR-0021): a
 * subscription belongs to the user, not to a project.
 *
 * Returns null when Web Push is not configured server-side so the caller
 * can gracefully fall back to foreground polling.
 */
export const registerPushSubscriptionAction = action({
  name: "todo-alerts.registerPush",
  schema: pushSubscriptionInput,
  permission: "todo-alerts:create",
  handler: async (input, ctx) => {
    if (!getPushConfig()) {
      // Push is not configured — signal that to the caller without an error.
      return null;
    }
    await upsertAlertSubscription(input, ctx.session.userId);
    return null;
  },
});

/**
 * The signed-in user's "Due soon" window (migration 059). RBAC todo-items:read:
 * every account that sees to-dos. It writes the user's own preference row only
 * (the id comes from the session), so like the view preferences it is not
 * audited: a per-user display setting, not project data.
 */
export const setDueSoonDaysAction = action({
  name: "todo-items.setDueSoonDays",
  schema: dueSoonDaysInput,
  permission: "todo-items:read",
  licence: "read",
  handler: async (input, ctx) => {
    await setDueSoonDays(ctx.session.userId, input.dueSoonDays);
    return { dueSoonDays: input.dueSoonDays };
  },
});

/** Place, move or stretch a to-do on the planner (Contributor on the to-do, checked in-proc; CONFLICT on stale RowVer). */
export const scheduleTodoItemAction = action({
  name: "todo-items.schedule",
  schema: scheduleTodoItemInput,
  permission: "todo-items:update",
  handler: async (input, ctx) => {
    await assertPastSlotIsStored(input, ctx.session.userId);
    return scheduleTodoItem(input, ctx.session.userId);
  },
});

/** The first other to-do on the user's planner booked across this slot, if any (slots never pass midnight). */
export const findScheduleConflictAction = action({
  name: "todo-items.findScheduleConflict",
  schema: scheduleConflictInput,
  permission: "todo-items:read",
  handler: async (input, ctx) => {
    const day = input.start.slice(0, 10);
    const entries = await listTodoSchedule({ from: day, to: day }, ctx.session.userId);
    const clash = findConflict(input, entries, input.todoItemId);
    return { conflict: clash ? { title: clash.title, start: clash.start, end: clash.end } : null };
  },
});

/** Retitle a to-do from the block that shows it (Contributor on the to-do, checked in-proc). */
export const renameTodoItemAction = action({
  name: "todo-items.rename",
  schema: renameTodoItemInput,
  permission: "todo-items:update",
  handler: (input, ctx) => renameTodoItem(input, ctx.session.userId),
});

/** Take a to-do off the planner; the to-do stays. */
export const unscheduleTodoItemAction = action({
  name: "todo-items.unschedule",
  schema: unscheduleTodoItemInput,
  permission: "todo-items:update",
  handler: (input, ctx) => unscheduleTodoItem(input, ctx.session.userId),
});

/** A new to-do typed into a planner slot (project level checked in-proc). */
export const createPlannerEntryAction = action({
  name: "todo-items.createPlannerEntry",
  schema: createPlannerEntryInput,
  permission: "todo-items:create",
  handler: (input, ctx) => createPlannerEntry(input, ctx.session.userId),
});
