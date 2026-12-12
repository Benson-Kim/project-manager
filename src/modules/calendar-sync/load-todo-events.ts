import { daysThatMoveWork } from "@/modules/todo-items/non-working-days";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import { listNonWorkingDays } from "@/modules/todo-items/repository/non-working-days";
import { listTodoCalendar } from "@/modules/todo-items/repository/todo-recurrence";
import type { CalendarTodo } from "@/modules/todo-items/schemas/todo-recurrence";
import type { IcsEvent } from "./ics";
import { todoEvents, windowChunks } from "./todo-events";

/**
 * The events for the to-dos `actorUserId` may see in a window of any length, read through the
 * calendar proc (and its access rule) a piece at a time. `todoItemId` keeps one to-do;
 * `withoutProject` keeps the to-dos with no project, as the /todo "No project" filter does.
 * `onlyMine` keeps the to-dos the actor created or is assigned to (a subscription, ADR-0086 §2.3).
 */
export async function loadTodoEvents({
  actorUserId,
  projectId,
  withoutProject = false,
  todoItemId = null,
  onlyMine = false,
  window,
  today,
  origin,
}: {
  actorUserId: number;
  projectId: number | null;
  withoutProject?: boolean;
  todoItemId?: number | null;
  onlyMine?: boolean;
  window: CalendarWindow;
  today: string;
  origin: string | null;
}): Promise<IcsEvent[]> {
  const keep = (todo: CalendarTodo) =>
    (todoItemId === null || todo.todoItemId === todoItemId) &&
    (!withoutProject || todo.projectId === null);
  const [pieces, notWorkedDays] = await Promise.all([
    Promise.all(
      windowChunks(window).map(async (piece) => ({
        piece,
        ...(await listTodoCalendar({ projectId, onlyMine, ...piece }, actorUserId)),
      })),
    ),
    listNonWorkingDays(window, actorUserId),
  ]);
  const notWorked = daysThatMoveWork(notWorkedDays);
  return pieces.flatMap(({ piece, todos, occurrences }) =>
    todoEvents({
      todos: todos.filter(keep),
      occurrences,
      window: piece,
      today,
      notWorked,
      origin,
    }),
  );
}
