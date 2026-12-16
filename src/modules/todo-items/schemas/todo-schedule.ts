import { z } from "zod";
import { actorAccessSchema } from "@/lib/auth/actor-access";
import { LOCAL_WALL_CLOCK } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import { isPastMinute, userNow } from "@/lib/not-past";
import { rowVerSchema } from "./todo-alert";

const t = messages.todoItems.planner;

export const PLANNER_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

/** "YYYY-MM-DDTHH:MM" wall clock, as a Date whose UTC fields hold it (the driver's convention). */
export function wallClockDate(value: string): Date {
  return new Date(`${value}:00Z`);
}

export function isPlannerTime(value: string): boolean {
  if (!PLANNER_TIME.test(value)) return false;
  const date = wallClockDate(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value;
}

export function nextMidnight(start: string): string {
  const day = new Date(`${start.slice(0, 10)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return `${day.toISOString().slice(0, 10)}T00:00`;
}

/**
 * Where a typed end time falls: on the start's own day, or on the next one when the clock has
 * already passed it, so 23:45 to 01:00 ends the next morning. The start's own time again is no
 * length at all, except 00:00 to 00:00, which is the whole day.
 */
export function slotEnd(start: string, endTime: string): string {
  const startTime = start.slice(11, 16);
  const nextDay = endTime < startTime || endTime === "00:00";
  return `${nextDay ? nextMidnight(start).slice(0, 10) : start.slice(0, 10)}T${endTime}`;
}

/** True when a slot carries on past the midnight that closes its first day. */
export function runsOvernight(slot: { start: string; end: string }): boolean {
  return slot.end > nextMidnight(slot.start);
}

export type SlotProblem = "order" | "length" | "past";

/** The user's current minute, and the start already stored, which may stay where it is. */
export interface SlotClock {
  now: string;
  startWas?: string;
}

/**
 * The slot rule the database holds (usp_TodoItem_AssertSlot, CK_TodoItem_Schedule),
 * and with a clock, no new start before the user's current minute.
 */
export function slotProblem(start: string, end: string, clock?: SlotClock): SlotProblem | null {
  if (end <= start) return "order";
  if (end > nextMidnight(start) && end >= `${nextMidnight(start).slice(0, 10)}${start.slice(10)}`)
    return "length";
  if (clock && start !== clock.startWas && isPastMinute(start, clock.now)) return "past";
  return null;
}

/** What to say about a slot's problem; a start in the past says which time has passed. */
export function slotProblemMessage(problem: SlotProblem, start: string): string {
  return problem === "past" ? t.past(start.slice(11, 16), start.slice(0, 10)) : t[problem];
}

const plannerTime = z.string().refine(isPlannerTime, t.timeFormat);
const id = z.number().int().positive();
const localNow = z.string().regex(LOCAL_WALL_CLOCK).optional();

function checkSlot(
  value: { start: string; end: string; startWas?: string; localNow?: string },
  ctx: z.RefinementCtx,
) {
  if (!isPlannerTime(value.start) || !isPlannerTime(value.end)) return;
  const problem = slotProblem(value.start, value.end, {
    now: userNow(value.localNow),
    startWas: value.startWas,
  });
  if (problem) {
    ctx.addIssue({
      code: "custom",
      path: [problem === "past" ? "start" : "end"],
      message: slotProblemMessage(problem, value.start),
    });
  }
}

export const scheduleTodoItemInput = z
  .strictObject({
    todoItemId: id,
    start: plannerTime,
    end: plannerTime,
    rowVer: rowVerSchema,
    startWas: plannerTime.optional(),
    localNow,
  })
  .superRefine(checkSlot);
export type ScheduleTodoItemInput = z.input<typeof scheduleTodoItemInput>;

export const unscheduleTodoItemInput = z.strictObject({ todoItemId: id, rowVer: rowVerSchema });
export type UnscheduleTodoItemInput = z.input<typeof unscheduleTodoItemInput>;

export const renameTodoItemInput = z.strictObject({
  todoItemId: id,
  title: z.string().trim().min(1, t.titleRequired).max(255),
  rowVer: rowVerSchema,
});
export type RenameTodoItemInput = z.input<typeof renameTodoItemInput>;

export const createPlannerEntryInput = z
  .strictObject({
    title: z.string().trim().min(1, t.titleRequired).max(255),
    projectId: id.nullable().optional(),
    start: plannerTime,
    end: plannerTime,
    localNow,
  })
  .superRefine(checkSlot);
export type CreatePlannerEntryInput = z.input<typeof createPlannerEntryInput>;

export const plannerWindowInput = z.strictObject({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  projectId: id.nullable().optional(),
});

const wallClock = z.date().transform((d) => d.toISOString().slice(0, 16));
const dateOnly = z
  .date()
  .nullable()
  .transform((d) => (d ? d.toISOString().slice(0, 10) : null));

export const renamedTodoRowSchema = z
  .object({ TodoItemId: z.number(), TodoItem: z.string(), RowVer: rowVerSchema })
  .transform((r) => ({ todoItemId: r.TodoItemId, title: r.TodoItem, rowVer: r.RowVer }));
export type RenamedTodo = z.output<typeof renamedTodoRowSchema>;

export const scheduledSlotRowSchema = z
  .object({
    TodoItemId: z.number(),
    ScheduledStart: wallClock.nullable(),
    ScheduledEnd: wallClock.nullable(),
    RowVer: rowVerSchema,
  })
  .transform((r) => ({
    todoItemId: r.TodoItemId,
    start: r.ScheduledStart,
    end: r.ScheduledEnd,
    rowVer: r.RowVer,
  }));
export type ScheduledSlot = z.output<typeof scheduledSlotRowSchema>;

export const plannerEntryRowSchema = z
  .object({
    TodoItemId: z.number(),
    ProjectId: z.number().nullable(),
    ProjectName: z.string().nullable(),
    TodoItem: z.string(),
    StartDate: dateOnly,
    DueDate: dateOnly,
    Priority: z.string().nullable(),
    Status: z.string().nullable(),
    Assignee: z.string().nullable(),
    AssigneePersonId: z.number().int().nullable().default(null),
    RowVer: rowVerSchema,
    ActorAccess: actorAccessSchema,
    ScheduledStart: wallClock,
    ScheduledEnd: wallClock,
  })
  .transform((r) => ({
    todoItemId: r.TodoItemId,
    projectId: r.ProjectId,
    projectName: r.ProjectName,
    title: r.TodoItem,
    startDate: r.StartDate,
    dueDate: r.DueDate,
    priority: r.Priority,
    status: r.Status,
    assignee: r.Assignee,
    assigneePersonId: r.AssigneePersonId,
    rowVer: r.RowVer,
    actorAccess: r.ActorAccess,
    start: r.ScheduledStart,
    end: r.ScheduledEnd,
  }));
export type PlannerEntry = z.output<typeof plannerEntryRowSchema>;
