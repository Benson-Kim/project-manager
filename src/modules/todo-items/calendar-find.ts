import type { CalendarEntry } from "./calendar";

/** One entry of the shown month that matches the search, in the order the calendar lists them. */
export interface FindMatch {
  key: string;
  day: string;
  /** The day lists it behind "+N more", so the month grid does not show it. */
  hidden: boolean;
}

export interface CalendarMatches {
  list: readonly FindMatch[];
  keys: ReadonlySet<string>;
  days: ReadonlySet<string>;
  /** Matches a day keeps behind "+N more", for the day that has any. */
  hiddenByDay: ReadonlyMap<string, number>;
}

export type FindMark = "none" | "match" | "current";

export interface FindCursor {
  index: number;
  /** Stepping has already stopped on the current match, so the next step moves on. */
  visited: boolean;
}

export const FIND_START: FindCursor = { index: 0, visited: false };

const fold = (text: string) => text.toLocaleLowerCase();

/** A literal, case-insensitive search over what a calendar entry shows: title, note line, assignee. */
export function entryMatches(entry: CalendarEntry, query: string): boolean {
  const needle = fold(query.trim());
  if (needle === "") return false;
  const { title, noteLine, assignee } = entry.todo;
  return [title, noteLine, assignee].some(
    (field) => field !== null && fold(field).includes(needle),
  );
}

/**
 * The matches among the days of `month`, which is what the screen lists as its own. A day shows
 * `shownPerDay` entries and hides the rest behind "+N more", so a match past that is `hidden`.
 */
export function calendarMatches(
  entries: readonly CalendarEntry[],
  query: string,
  month: string,
  shownPerDay: number,
): CalendarMatches {
  const list: FindMatch[] = [];
  const seenOnDay = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.day.startsWith(month)) continue;
    const position = seenOnDay.get(entry.day) ?? 0;
    seenOnDay.set(entry.day, position + 1);
    if (entryMatches(entry, query))
      list.push({ key: entry.key, day: entry.day, hidden: position >= shownPerDay });
  }
  const hiddenByDay = new Map<string, number>();
  for (const match of list)
    if (match.hidden) hiddenByDay.set(match.day, (hiddenByDay.get(match.day) ?? 0) + 1);
  return {
    list,
    keys: new Set(list.map((match) => match.key)),
    days: new Set(list.map((match) => match.day)),
    hiddenByDay,
  };
}

/**
 * The next or previous match, wrapping round. A current match that hides behind "+N more" is
 * stopped on first, so the first step shows it instead of skipping past it.
 */
export function stepMatch(
  cursor: FindCursor,
  list: readonly FindMatch[],
  direction: 1 | -1,
): FindCursor {
  const count = list.length;
  if (count === 0) return FIND_START;
  const index = Math.min(cursor.index, count - 1);
  if (!cursor.visited && list[index].hidden) return { index, visited: true };
  return { index: (index + direction + count) % count, visited: true };
}

export function currentMatch(matches: CalendarMatches, cursor: FindCursor): FindMatch | null {
  return matches.list[cursor.index] ?? null;
}

export function entryMark(matches: CalendarMatches, cursor: FindCursor, key: string): FindMark {
  if (currentMatch(matches, cursor)?.key === key) return "current";
  return matches.keys.has(key) ? "match" : "none";
}

export function dayMark(matches: CalendarMatches, cursor: FindCursor, day: string): FindMark {
  if (currentMatch(matches, cursor)?.day === day) return "current";
  return matches.days.has(day) ? "match" : "none";
}

/** The current match is one this day keeps behind "+N more". */
export function currentHiddenOn(
  matches: CalendarMatches,
  cursor: FindCursor,
  day: string,
): boolean {
  const current = currentMatch(matches, cursor);
  return current !== null && current.hidden && current.day === day;
}

export type FindShortcut = "open" | "refocus" | "ignore";

export interface ShortcutKey {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** Focus is in a field the person types in, which the browser's own find belongs to. */
  inTextField: boolean;
  inFindBar: boolean;
  /** A dialog covers the calendar. */
  modalOpen: boolean;
}

/**
 * What Ctrl+F (or Cmd+F) does on the calendar. Anywhere a person is typing, or behind a dialog,
 * it is left to the browser's own find; "ignore" also covers every other key.
 */
export function findShortcutAction(event: ShortcutKey): FindShortcut {
  const isFind =
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "f";
  if (!isFind) return "ignore";
  if (event.inFindBar) return "refocus";
  return event.inTextField || event.modalOpen ? "ignore" : "open";
}
