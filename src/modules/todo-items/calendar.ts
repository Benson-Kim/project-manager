import { isCalendarDay, isCalendarMonth } from "@/lib/day-input";
import { messages } from "@/lib/messages";
import { nextDayWorked } from "./non-working-days";
import { expandOccurrences, type CalendarWindow, type Occurrence } from "./recurrence";
import { isClosedStatus } from "./schemas/todo-item";
import type { CalendarTodo, TodoOccurrenceRow } from "./schemas/todo-recurrence";

const DAY_MS = 86_400_000;
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayOf = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);

/** One thing a calendar day shows: a one-off to-do, or one occurrence of a series. */
export interface CalendarEntry {
  /** Unique in the window: the to-do, plus the occurrence key for a series. */
  key: string;
  todo: CalendarTodo;
  /** The day it shows on, "YYYY-MM-DD". */
  day: string;
  /** The day it was due on, when that day is not worked and it moved to the next one. */
  pushedFrom: string | null;
  /** "HH:MM" for an hourly series; null for a whole day. */
  time: string | null;
  status: string | null;
  /** Null for a one-off. */
  occurrence: {
    occursAt: string;
    movedTo: string | null;
    isSkipped: boolean;
    /** The series' due date moved with this occurrence, so it keeps its length. */
    dueDate: string | null;
    /** Null while the occurrence has no row of its own. */
    rowVer: number | null;
  } | null;
}

export interface CalendarEntries {
  entries: CalendarEntry[];
  /** How many series were cut short at MAX_OCCURRENCES_PER_WINDOW, for the screen to say so. */
  cut: number;
}

const inWindow = (day: string, window: CalendarWindow) => day >= window.from && day <= window.to;

/**
 * The window's entries, by day, then time, then title. A one-off shows on its StartDate. A series
 * shows each occurrence its rule generates on the day it starts, or was moved to; a row the rule
 * no longer generates is ignored, as in expandOccurrences. A closed series ends its occurrences
 * after `today` (ADR-0059 decision 3).
 */
export function calendarEntries(
  todos: readonly CalendarTodo[],
  rows: readonly TodoOccurrenceRow[],
  window: CalendarWindow,
  today: string,
  notWorked: ReadonlySet<string> = new Set(),
): CalendarEntries {
  const rowsOf = new Map<number, TodoOccurrenceRow[]>();
  for (const row of rows) rowsOf.set(row.todoItemId, [...(rowsOf.get(row.todoItemId) ?? []), row]);
  const entries: CalendarEntry[] = [];
  let cut = 0;

  for (const todo of todos) {
    const rule = todo.rule;
    if (rule === null) {
      const day = todo.slot?.start.slice(0, 10) ?? todo.startDate;
      if (day !== null && inWindow(day, window))
        entries.push({
          key: String(todo.todoItemId),
          todo,
          day,
          time: todo.slot?.start.slice(11, 16) ?? null,
          status: todo.status,
          occurrence: null,
          pushedFrom: null,
        });
      continue;
    }
    if (todo.startDate === null) continue;

    const series = { startDate: todo.startDate, dueDate: todo.dueDate };
    const own = new Map((rowsOf.get(todo.todoItemId) ?? []).map((row) => [row.occursAt, row]));
    const expansion = expandOccurrences(series, rule, window);
    if (expansion.more > 0) cut++;
    const generated = new Map(expansion.occurrences.map((o) => [o.occursAt, o]));
    for (const row of own.values()) {
      if (row.movedTo === null || generated.has(row.occursAt)) continue;
      const day = row.occursAt.slice(0, 10);
      const found = expandOccurrences(
        series,
        rule,
        { from: day, to: day },
        Infinity,
      ).occurrences.find((o) => o.occursAt === row.occursAt);
      if (found) generated.set(found.occursAt, found);
    }

    const ended = isClosedStatus(todo.status);
    for (const o of generated.values()) {
      const row = own.get(o.occursAt);
      const startsAt = row?.movedTo ?? o.occursAt;
      const day = startsAt.slice(0, 10);
      if (!inWindow(day, window) || (ended && day > today)) continue;
      entries.push({
        key: `${todo.todoItemId}@${o.occursAt}`,
        todo,
        day,
        pushedFrom: null,
        time: rule.unit === "Hour" ? startsAt.slice(11, 16) : null,
        status: row?.status ?? null,
        occurrence: {
          occursAt: o.occursAt,
          movedTo: row?.movedTo ?? null,
          isSkipped: row?.isSkipped ?? false,
          dueDate: movedDue(o, day),
          rowVer: row?.rowVer ?? null,
        },
      });
    }
  }

  if (notWorked.size > 0)
    for (const entry of entries) {
      const moved = nextDayWorked(entry.day, notWorked);
      if (moved === entry.day) continue;
      entry.pushedFrom = entry.day;
      entry.day = moved;
    }

  entries.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (a.time ?? "").localeCompare(b.time ?? "") ||
      (a.todo.title ?? "").localeCompare(b.todo.title ?? "") ||
      a.key.localeCompare(b.key),
  );
  return { entries, cut };
}

/**
 * Whether the viewer has an alert waiting on this entry. A one-off carries its to-do's alert; a
 * series has one alert, which belongs to the occurrence on the alert's day.
 */
export function entryHasAlert(entry: CalendarEntry): boolean {
  const { alertDay } = entry.todo;
  return alertDay !== null && (entry.occurrence === null || alertDay === entry.day);
}

/** The to-dos with an alert that sit past the first `limit`, hidden behind a day's "+N more" row. */
export function hiddenAlerted(entries: readonly CalendarEntry[], limit: number): number[] {
  return entries
    .slice(limit)
    .filter(entryHasAlert)
    .map((entry) => entry.todo.todoItemId);
}

/** How many of a day's entries are hidden behind its "+N more" row with an alert. */
export function hiddenAlertCount(entries: readonly CalendarEntry[], limit: number): number {
  return hiddenAlerted(entries, limit).length;
}

function movedDue(o: Occurrence, day: string): string | null {
  if (o.dueDate === null) return null;
  return ymdOf(dayOf(o.dueDate) + dayOf(day) - dayOf(o.occursAt.slice(0, 10)));
}

/** The last month whose six weeks still end inside the range a date can be stored in. */
const LAST_MONTH = "9999-11";

/** UTC midnight: Date.UTC on its own reads a year of 0 to 99 as 1900 to 1999. */
function utcDay(year: number, month: number, day: number): number {
  const ms = Date.UTC(year, month, day);
  if (year < 0 || year > 99) return ms;
  const date = new Date(ms);
  date.setUTCFullYear(year);
  return date.getTime();
}

/**
 * The month to show, "YYYY-MM": `?month=` when it names a real month, else the one `today` is in.
 * Any month a date can be stored in is reachable, so a to-do or a day off years ahead needs no
 * stepping through every month between.
 */
export function calendarMonth(value: string | undefined, today: string): string {
  if (value === undefined || !isCalendarMonth(value)) return today.slice(0, 7);
  return value > LAST_MONTH ? LAST_MONTH : value;
}

/** "December 2026" for "2026-12", in English whatever language the PC is set to. */
export function monthName(month: string): string {
  const [year, monthNumber] = month.split("-");
  return `${messages.todoItems.repeat.months[Number(monthNumber) - 1]} ${year}`;
}

/** The day `?day=` names for a new to-do, or null when it is not a real "YYYY-MM-DD" date. */
export function calendarDay(value: string | undefined): string | null {
  return value !== undefined && isCalendarDay(value) ? value : null;
}

export interface MonthGrid {
  /** Six Monday-first weeks: 42 days, "YYYY-MM-DD". */
  days: string[];
  /** The days the grid covers, which is the window it reads (inside CALENDAR_MAX_DAYS). */
  window: CalendarWindow;
  previous: string;
  next: string;
}

export function monthGrid(month: string): MonthGrid {
  const [year, monthNumber] = month.split("-").map(Number);
  const first = utcDay(year, monthNumber - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const start = first - lead * DAY_MS;
  const days = Array.from({ length: 42 }, (_, i) => ymdOf(start + i * DAY_MS));
  const shift = (n: number) => ymdOf(utcDay(year, monthNumber - 1 + n, 1)).slice(0, 7);
  return {
    days,
    window: { from: ymdOf(start), to: ymdOf(start + 41 * DAY_MS) },
    previous: shift(-1),
    next: shift(1),
  };
}

/** The to-do bar's search, status and priority, as the calendar applies them (`?q`, `?status`, `?priority`). */
export interface CalendarFilters {
  q: string | null;
  status: string | null;
  priority: string | null;
}

const same = (a: string | null, b: string) => (a ?? "").toLowerCase() === b.toLowerCase();

/**
 * Whether an entry passes the bar's filters, so a view switch keeps showing the same to-dos: the
 * title holds the search, and the status (this time's, for a series) and priority match.
 */
export function matchesCalendarFilters(entry: CalendarEntry, f: CalendarFilters): boolean {
  return matchesTodoFilters(
    {
      title: entry.todo.title,
      status: entry.status ?? entry.todo.status,
      priority: entry.todo.priority,
    },
    f,
  );
}

/** The same test for anything with a title, status and priority (a planner block). */
export function matchesTodoFilters(
  item: { title: string | null; status: string | null; priority: string | null },
  f: CalendarFilters,
): boolean {
  const q = f.q?.trim().toLowerCase();
  if (q && !(item.title ?? "").toLowerCase().includes(q)) return false;
  if (f.status && !same(item.status, f.status)) return false;
  if (f.priority && !same(item.priority, f.priority)) return false;
  return true;
}
