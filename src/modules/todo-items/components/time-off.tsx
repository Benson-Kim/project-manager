"use client";

import { createContext, useContext } from "react";
import { formatDate } from "@/lib/format";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { timeOffConflict } from "../non-working-days";
import type { NonWorkingDay } from "../schemas/non-working-day";
import { NON_WORKING_DAY_EMOJI } from "./non-working-day-mark";

const N = todoItemsMessages.nonWorkingDays;

/**
 * The time off the page loaded (ADR-0089), for every view of its to-dos: the list, the board,
 * the calendar, the planner and the drawer read the same rows from here.
 */
const TimeOffContext = createContext<readonly NonWorkingDay[]>([]);

export function TimeOffProvider({
  days,
  children,
}: {
  days: readonly NonWorkingDay[];
  children: React.ReactNode;
}) {
  return <TimeOffContext.Provider value={days}>{children}</TimeOffContext.Provider>;
}

/** The day a to-do occupies: its planner slot's day, else its due date ("YYYY-MM-DD"). */
export function occupiedDay(todo: {
  ScheduledStart?: Date | null;
  DueDate: Date | null;
}): string | null {
  const at = todo.ScheduledStart ?? todo.DueDate;
  return at ? at.toISOString().slice(0, 10) : null;
}

/** The time off a to-do lands on, if any. */
export function useTimeOffConflict(personId: number | null, day: string | null) {
  return timeOffConflict({ personId, day }, useContext(TimeOffContext));
}

/**
 * "Away" beside a to-do whose person is out on its day: a warning, never a block (ADR-0089 §2.5).
 * `full` writes the whole sentence, for the drawer.
 */
export function TimeOffBadge({
  personId,
  day,
  full = false,
  className = "",
}: {
  personId: number | null;
  day: string | null;
  full?: boolean;
  className?: string;
}) {
  const conflict = useTimeOffConflict(personId, day);
  if (!conflict || !day) return null;
  const text = N.conflict(
    conflict.personName ?? "",
    N[conflict.kind].toLowerCase(),
    formatDate(day),
  );
  if (full)
    return (
      <p
        role="status"
        data-testid="todo-time-off-warning"
        className={`rounded-md border border-warning bg-warning-soft px-2 py-1 text-xs text-warning ${className}`}
      >
        <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[conflict.icon]} </span>
        {text}
      </p>
    );
  return (
    <span
      title={text}
      data-testid="todo-time-off-badge"
      className={`inline-flex items-center gap-1 rounded-full border border-warning bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning ${className}`}
    >
      <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[conflict.icon]}</span>
      {N.away}
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** "Who's out" on a calendar day: each person away, with their mark and what the day is. */
export function WhoIsOut({ out }: { out: readonly NonWorkingDay[] | undefined }) {
  if (!out?.length) return null;
  return (
    <ul
      aria-label={N.whosOut}
      className="mt-1 flex flex-col gap-0.5"
      data-testid="calendar-whos-out"
    >
      {out.map((day) => (
        <li
          key={day.nonWorkingDayId}
          title={
            day.note ? `${N.outOn(day.personName ?? "", N[day.kind])} — ${day.note}` : undefined
          }
          className="flex items-center gap-1 truncate text-[11px] text-ink-muted"
        >
          <span aria-hidden="true">{NON_WORKING_DAY_EMOJI[day.icon]}</span>
          <span className="truncate">{N.outOn(day.personName ?? "", N[day.kind])}</span>
        </li>
      ))}
    </ul>
  );
}
