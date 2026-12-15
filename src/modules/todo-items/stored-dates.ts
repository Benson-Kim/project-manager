import { AppError } from "@/lib/errors";
import { toDateInput } from "@/lib/format";
import { messages } from "@/lib/messages";
import { isPastDay, isPastMinute, userNow } from "@/lib/not-past";
import { getTodoItemById } from "./repository/todo-items";
import { slotProblemMessage } from "./schemas/todo-schedule";
import { listTodoSchedule } from "./repository/todo-schedule";

/**
 * A form or a planner drag may leave a date that has already gone by, but only when it is exactly
 * what is stored. The browser says so ("startDateWas", "startWas"), and a browser can say anything,
 * so the schema lets such a date through and these checks hold it against the stored row.
 */
export async function assertPastDatesAreStored(
  input: {
    todoItemId: number;
    startDate: Date | null;
    dueDate: Date | null;
    localNow?: string;
  },
  actorUserId: number,
): Promise<void> {
  const now = userNow(input.localNow);
  const sent = {
    StartDate: input.startDate ? toDateInput(input.startDate) : null,
    DueDate: input.dueDate ? toDateInput(input.dueDate) : null,
  } as const;
  const past = (Object.keys(sent) as (keyof typeof sent)[]).filter((field) => {
    const day = sent[field];
    return day !== null && isPastDay(day, now);
  });
  if (past.length === 0) return;
  const stored = await getTodoItemById(input.todoItemId, actorUserId);
  for (const field of past) {
    if (toDateInput(stored[field]) !== sent[field]) {
      throw new AppError("VALIDATION", messages.todoItems.pastDate);
    }
  }
}

export async function assertPastSlotIsStored(
  input: { todoItemId: number; start: string; localNow?: string },
  actorUserId: number,
): Promise<void> {
  if (!isPastMinute(input.start, userNow(input.localNow))) return;
  const day = input.start.slice(0, 10);
  const booked = await listTodoSchedule({ from: day, to: day }, actorUserId);
  const stored = booked.find((entry) => entry.todoItemId === input.todoItemId);
  if (!stored || stored.start !== input.start) {
    throw new AppError("VALIDATION", slotProblemMessage("past", input.start));
  }
}
