import { messages } from "@/lib/messages";
import { calendarEntries } from "@/modules/todo-items/calendar";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import { CALENDAR_MAX_DAYS } from "@/modules/todo-items/recurrence";
import { isClosedStatus } from "@/modules/todo-items/schemas/todo-item";
import type { CalendarTodo, TodoOccurrenceRow } from "@/modules/todo-items/schemas/todo-recurrence";
import type { IcsEvent, IcsWhen } from "./ics";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** An hourly occurrence with no planner slot to take its length from. */
const DEFAULT_MINUTES = 60;
/** How far back a subscribed calendar or a single to-do's file reaches, and how far ahead (§2.3). */
export const FEED_DAYS_BACK = 14;
export const FEED_DAYS_AHEAD = 90;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const addMinutes = (at: string, minutes: number) =>
  new Date(Date.parse(`${at}:00Z`) + minutes * MINUTE_MS).toISOString().slice(0, 16);
const minutesBetween = (start: string, end: string) =>
  Math.round((Date.parse(`${end}:00Z`) - Date.parse(`${start}:00Z`)) / MINUTE_MS);

/** The window a subscription link, or one to-do's file, covers. */
export function feedWindow(today: string): CalendarWindow {
  return { from: addDays(today, -FEED_DAYS_BACK), to: addDays(today, FEED_DAYS_AHEAD) };
}

/** A long window, as the pieces the calendar proc reads at once (at most CALENDAR_MAX_DAYS). */
export function windowChunks(window: CalendarWindow): CalendarWindow[] {
  const chunks: CalendarWindow[] = [];
  for (let from = window.from; from <= window.to; from = addDays(from, CALENDAR_MAX_DAYS)) {
    const end = addDays(from, CALENDAR_MAX_DAYS - 1);
    chunks.push({ from, to: end < window.to ? end : window.to });
  }
  return chunks;
}

/** Where an event links back to: the to-do in the server edition; none on the desktop (§2.3). */
export function todoLink(origin: string | null, todoItemId: number): string | null {
  return origin === null ? null : `${origin}/todo?id=${todoItemId}`;
}

function describe(todo: CalendarTodo, url: string | null): string | null {
  const lines = [
    todo.projectName ? `${messages.calendarSync.projectLine}: ${todo.projectName}` : null,
    url,
  ].filter((line): line is string => line !== null);
  return lines.length > 0 ? lines.join("\n") : null;
}

function eventOf(
  todo: CalendarTodo,
  when: IcsWhen,
  origin: string | null,
  occursAt: string | null,
): IcsEvent {
  const url = todoLink(origin, todo.todoItemId);
  return {
    uid: `todo-${todo.todoItemId}${occursAt ? `-${occursAt.replace(/\D/g, "")}` : ""}@modulus`,
    title: todo.title?.trim() || messages.calendarSync.untitled,
    when,
    description: describe(todo, url),
    url,
  };
}

/**
 * The calendar events for a window's to-dos (ADR-0086 §2.3). A one-off on the planner is a timed
 * event at its slot; otherwise an all-day event on its due date (its start date when it has none).
 * A repeat is one event per occurrence, as the app's own calendar places them: moved occurrences
 * where they moved to, skipped ones left out. Completed and cancelled to-dos are left out.
 */
export function todoEvents({
  todos,
  occurrences,
  window,
  today,
  notWorked,
  origin,
}: {
  todos: readonly CalendarTodo[];
  occurrences: readonly TodoOccurrenceRow[];
  window: CalendarWindow;
  today: string;
  notWorked: ReadonlySet<string>;
  origin: string | null;
}): IcsEvent[] {
  const events: IcsEvent[] = [];
  const inWindow = (day: string) => day >= window.from && day <= window.to;

  for (const todo of todos) {
    if (todo.rule !== null || isClosedStatus(todo.status)) continue;
    if (todo.slot !== null) {
      if (inWindow(todo.slot.start.slice(0, 10)))
        events.push(
          eventOf(todo, { kind: "time", start: todo.slot.start, end: todo.slot.end }, origin, null),
        );
      continue;
    }
    const day = todo.dueDate ?? todo.startDate;
    if (day !== null && inWindow(day))
      events.push(eventOf(todo, { kind: "day", day }, origin, null));
  }

  const series = todos.filter((todo) => todo.rule !== null && !isClosedStatus(todo.status));
  const { entries } = calendarEntries(series, occurrences, window, today, notWorked);
  for (const entry of entries) {
    if (entry.occurrence === null || entry.occurrence.isSkipped || isClosedStatus(entry.status))
      continue;
    const { todo } = entry;
    let when: IcsWhen = { kind: "day", day: entry.day };
    if (entry.time !== null) {
      const start = `${entry.day}T${entry.time}`;
      const length = todo.slot ? minutesBetween(todo.slot.start, todo.slot.end) : DEFAULT_MINUTES;
      when = { kind: "time", start, end: addMinutes(start, length > 0 ? length : DEFAULT_MINUTES) };
    }
    events.push(eventOf(todo, when, origin, entry.occurrence.occursAt));
  }

  return events.sort(
    (a, b) => startOf(a.when).localeCompare(startOf(b.when)) || a.uid.localeCompare(b.uid),
  );
}

const startOf = (when: IcsWhen) => (when.kind === "day" ? when.day : when.start);
