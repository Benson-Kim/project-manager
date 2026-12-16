import type { NonWorkingDay, NonWorkingDayKind } from "./schemas/non-working-day";

/** A statutory holiday is everyone's, so it reads before the person's own day. */
const ORDER: Record<NonWorkingDayKind, number> = {
  holiday: 0,
  vacation: 1,
  off: 2,
  sick: 3,
  training: 4,
};

/**
 * The window's non-working days keyed by the day they fall on, ignoring anything outside it.
 * A day can carry both a statutory holiday and the viewer's own vacation; the holiday comes
 * first, and two rows of the same kind keep a stable order by their id.
 */
export function nonWorkingDaysByDay(
  days: readonly NonWorkingDay[],
  window?: { from: string; to: string },
): Map<string, NonWorkingDay[]> {
  const byDay = new Map<string, NonWorkingDay[]>();
  for (const day of days) {
    // Someone else's time off is not the viewer's day off: it is listed under "Who's out".
    if (day.scope === "person") continue;
    if (window && (day.day < window.from || day.day > window.to)) continue;
    const list = byDay.get(day.day);
    if (list) list.push(day);
    else byDay.set(day.day, [day]);
  }
  for (const list of byDay.values())
    list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.nonWorkingDayId - b.nonWorkingDayId);
  return byDay;
}

/** The day's own marker, when it has one: what the calendar cell shows. */
export function markerFor(
  byDay: Map<string, NonWorkingDay[]>,
  day: string,
): NonWorkingDay | undefined {
  return byDay.get(day)?.[0];
}

const DAY_MS = 86_400_000;

/**
 * Whether a day of this kind carries work over to the next day worked. The client asked for the
 * marks to be marks and nothing more: a to-do due on a vacation day, a day off or a statutory
 * holiday stays on the day it was given. This is the only place that decides it, so changing a
 * kind's mind is one word here and every screen follows.
 */
const MOVES_WORK: Record<NonWorkingDayKind, boolean> = {
  vacation: false,
  holiday: false,
  off: false,
  sick: false,
  training: false,
};

/**
 * The days that move the work landing on them, for the callers that only ask whether a date
 * carries its to-dos over. A date marked more than once moves if any of its marks does.
 */
export const daysThatMoveWork = (days: readonly NonWorkingDay[]): Set<string> =>
  new Set(
    days.filter((day) => day.scope !== "person" && MOVES_WORK[day.kind]).map((day) => day.day),
  );

/**
 * The first day from `day` onwards that is worked. A run longer than a year is left alone rather
 * than walked forever, so a mistake in the data cannot hang a page.
 */
export function nextDayWorked(day: string, notWorked: ReadonlySet<string>): string {
  if (!notWorked.has(day)) return day;
  let cursor = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(cursor)) return day;
  for (let step = 0; step < 366; step++) {
    cursor += DAY_MS;
    const next = new Date(cursor).toISOString().slice(0, 10);
    if (!notWorked.has(next)) return next;
  }
  return day;
}

/** The days the viewer does not work: holidays and their own days, not other people's time off. */
export const viewerDaysOff = (days: readonly NonWorkingDay[]): NonWorkingDay[] =>
  days.filter((day) => day.scope !== "person");

/**
 * Who is away on each day of the window (ADR-0089): everyone's time off, and the viewer's own
 * days under their name, one entry per person per day, by name.
 */
export function whoIsOut(
  days: readonly NonWorkingDay[],
  window?: { from: string; to: string },
): Map<string, NonWorkingDay[]> {
  const byDay = new Map<string, NonWorkingDay[]>();
  for (const day of days) {
    if (day.personId === null || day.kind === "holiday") continue;
    if (window && (day.day < window.from || day.day > window.to)) continue;
    const list = byDay.get(day.day) ?? [];
    if (!list.some((d) => d.personId === day.personId)) list.push(day);
    byDay.set(day.day, list);
  }
  for (const list of byDay.values())
    list.sort((a, b) => (a.personName ?? "").localeCompare(b.personName ?? ""));
  return byDay;
}

/**
 * The time off a to-do lands on (ADR-0089 §2.5): its person is away on the day it occupies — its
 * planner slot's day, else its due date. A to-do with no linked person has no conflict.
 */
export function timeOffConflict(
  todo: { personId: number | null; day: string | null },
  days: readonly NonWorkingDay[],
): NonWorkingDay | null {
  if (todo.personId === null || todo.day === null) return null;
  return (
    days.find((d) => d.personId === todo.personId && d.day === todo.day && d.kind !== "holiday") ??
    null
  );
}

/** The window the to-do pages read time off for: a month back, a year ahead (ADR-0089 §2.5). */
export function timeOffWindow(today: string): { from: string; to: string } {
  const at = Date.parse(`${today}T00:00:00Z`);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(at - 31 * DAY_MS), to: iso(at + 365 * DAY_MS) };
}

/** True when an outer date window completely covers an inner window. */
export function windowContains(
  outer: { from: string; to: string },
  inner: { from: string; to: string },
): boolean {
  return outer.from <= inner.from && outer.to >= inner.to;
}
