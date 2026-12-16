import {
  calendarEntries,
  calendarMonth,
  monthGrid,
  type CalendarEntry,
  type MonthGrid,
} from "../calendar";
import { daysThatMoveWork, windowContains } from "../non-working-days";
import { listNonWorkingDays } from "../repository/non-working-days";
import { listTodoCalendar } from "../repository/todo-recurrence";
import type { NonWorkingDay } from "../schemas/non-working-day";

export interface TodoCalendarData {
  month: string;
  grid: MonthGrid;
  today: string;
  entries: CalendarEntry[];
  cut: number;
  /** Vacation days, days off and statutory holidays in the window: markers, not entries. */
  nonWorkingDays: NonWorkingDay[];
}

/**
 * The calendar month `?month=` asks for (else today's), read for one project, or all the actor can
 * see. `today` is the viewer's day, not the server's (ADR-0077) — the caller injects it from
 * `viewerToday()`, so the "today" ring and the "add a to-do here" day are the viewer's own date.
 */
export async function loadTodoCalendar(
  scope: { month: string | undefined; projectId: number | null; withoutProject?: boolean },
  actorUserId: number,
  today: string,
  prefetched?: { window: { from: string; to: string }; daysPromise: Promise<NonWorkingDay[]> },
): Promise<TodoCalendarData> {
  const month = calendarMonth(scope.month, today);
  const grid = monthGrid(month);
  const canReusePrefetch =
    prefetched !== undefined && windowContains(prefetched.window, grid.window);
  const [{ todos, occurrences }, nonWorkingDays] = await Promise.all([
    listTodoCalendar({ projectId: scope.projectId, ...grid.window }, actorUserId),
    canReusePrefetch
      ? prefetched.daysPromise.then((days) =>
          days.filter((d) => d.day >= grid.window.from && d.day <= grid.window.to),
        )
      : listNonWorkingDays(grid.window, actorUserId),
  ]);
  const shown = scope.withoutProject ? todos.filter((todo) => todo.projectId === null) : todos;
  const { entries, cut } = calendarEntries(
    shown,
    occurrences,
    grid.window,
    today,
    daysThatMoveWork(nonWorkingDays),
  );
  return { month, grid, today, entries, cut, nonWorkingDays };
}
