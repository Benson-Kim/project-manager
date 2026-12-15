import { ZodError } from "zod";
import { AppError, type AppErrorCode } from "@/lib/errors";
import { getTodoItemById, updateTodoItem } from "@/modules/todo-items/repository/todo-items";
import {
  listTodoCalendar,
  setTodoOccurrence,
} from "@/modules/todo-items/repository/todo-recurrence";
import {
  scheduleTodoItem,
  unscheduleTodoItem,
} from "@/modules/todo-items/repository/todo-schedule";
import {
  todoItemFormValues,
  updateTodoItemFormSchema,
} from "@/modules/todo-items/schemas/todo-item-form";
import type { IcsEvent, IcsWhen } from "../ics";
import { eventKey, keyText } from "./sync-plan";
import type { TodoMover } from "./sync-run";
import { instantToWall } from "./wall-clock";

const DAY_MS = 86_400_000;
const REFUSED: readonly AppErrorCode[] = [
  "NOT_FOUND",
  "CONFLICT",
  "FORBIDDEN_ROW",
  "FORBIDDEN",
  "VALIDATION",
];

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const shiftDay = (day: string, days: number) =>
  new Date((dayNumber(day) + days) * DAY_MS).toISOString().slice(0, 10);
const dayText = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/** A change the app's own rules turn down; anything else is an outage and stops the sync. */
async function refusedAsFalse(change: () => Promise<boolean>): Promise<boolean> {
  try {
    return await change();
  } catch (error) {
    if (error instanceof ZodError) return false;
    if (error instanceof AppError && REFUSED.includes(error.code)) return false;
    throw error;
  }
}

/**
 * Applies what the person did to an event in their calendar app to the to-do it stands for,
 * through the same procs and checks as the planner: a moved event moves the slot, the due date
 * (and start date with it) or that one occurrence; a deleted event takes the to-do off the planner
 * or brings a moved occurrence back. A to-do is never deleted from here. False means the app keeps
 * its version, which the sync then writes back to the calendar.
 */
export function createTodoMover({
  actorUserId,
  timeZone,
  wanted,
  now,
}: {
  actorUserId: number;
  timeZone: string;
  wanted: readonly IcsEvent[];
  now: Date;
}): TodoMover {
  const localNow = `${instantToWall(now.toISOString(), timeZone)}:00`;
  const timedByOccurrence = new Map<string, boolean>();
  const placed = new Set<number>();
  for (const event of wanted) {
    const key = eventKey(event.uid);
    if (key === null) continue;
    const timed = event.when.kind === "time";
    if (key.occursAt !== null) timedByOccurrence.set(keyText(key), timed);
    else if (timed) placed.add(key.todoItemId);
  }

  async function storedOccurrence(todoItemId: number, occursAt: string) {
    const day = occursAt.slice(0, 10);
    const { occurrences: rows } = await listTodoCalendar(
      { projectId: null, from: day, to: day, onlyMine: true },
      actorUserId,
    );
    return rows.find((row) => row.todoItemId === todoItemId && row.occursAt === occursAt) ?? null;
  }

  async function setMovedTo(todoItemId: number, occursAt: string, movedTo: string | null) {
    const row = await storedOccurrence(todoItemId, occursAt);
    if (movedTo === null && !row?.movedTo) return false;
    await setTodoOccurrence(
      {
        todoItemId,
        occursAt,
        status: row?.status ?? null,
        movedTo: movedTo === occursAt ? null : movedTo,
        isSkipped: false,
        rowVer: row?.rowVer ?? null,
      },
      actorUserId,
    );
    return true;
  }

  async function moveOneOff(todoItemId: number, when: IcsWhen) {
    const row = await getTodoItemById(todoItemId, actorUserId);
    const rowVer = String(row.RowVer);
    if (when.kind === "time") {
      await scheduleTodoItem(
        { todoItemId, start: when.start, end: when.end, rowVer, localNow },
        actorUserId,
      );
      return true;
    }
    if (placed.has(todoItemId)) return false;
    const form = todoItemFormValues(row);
    const startDate = dayText(form.startDate);
    const dueDate = dayText(form.dueDate);
    const shown = dueDate || startDate;
    if (!shown) return false;
    const days = dayNumber(when.day) - dayNumber(shown);
    await updateTodoItem(
      updateTodoItemFormSchema.parse({
        ...form,
        rowVer,
        startDate: startDate && shiftDay(startDate, days),
        dueDate: dueDate && shiftDay(dueDate, days),
        localNow,
      }),
      actorUserId,
    );
    return true;
  }

  async function unplaceOneOff(todoItemId: number) {
    if (!placed.has(todoItemId)) return false;
    const row = await getTodoItemById(todoItemId, actorUserId);
    await unscheduleTodoItem({ todoItemId, rowVer: String(row.RowVer) }, actorUserId);
    return true;
  }

  return {
    move: (key, when) =>
      refusedAsFalse(async () => {
        const { todoItemId, occursAt } = key;
        if (occursAt === null) return moveOneOff(todoItemId, when);
        const timed = timedByOccurrence.get(keyText(key));
        if (timed === undefined) return false;
        const movedTo =
          when.kind === "time" && timed
            ? `${when.start}:00`
            : `${when.kind === "time" ? when.start.slice(0, 10) : when.day}${occursAt.slice(10)}`;
        return setMovedTo(todoItemId, occursAt, movedTo);
      }),
    unplace: (key) =>
      refusedAsFalse(async () => {
        const { todoItemId, occursAt } = key;
        if (occursAt === null) return unplaceOneOff(todoItemId);
        return timedByOccurrence.has(keyText(key)) ? setMovedTo(todoItemId, occursAt, null) : false;
      }),
  };
}
