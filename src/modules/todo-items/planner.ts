import type { CalendarEntry } from "./calendar";
import { isCalendarDay } from "@/lib/day-input";
import type { PlannerEntry } from "./schemas/todo-schedule";
import { messages } from "@/lib/messages";
import {
  nextMidnight,
  runsOvernight,
  slotEnd,
  slotProblem,
  type SlotClock,
  type SlotProblem,
} from "./schemas/todo-schedule";

export const PLANNER_DAYS = 3;
export const SLOT_MINUTES = 15;
export const DAY_MINUTES = 24 * 60;
export const HOUR_PX = 48;
export const OPEN_AT_MINUTES = 8 * 60;

export interface Slot {
  start: string;
  end: string;
}

export interface PlannerWindow {
  days: string[];
  from: string;
  to: string;
}

const FIRST_DAY = "0001-01-01";
const LAST_DAY = "9999-12-31";
const LAST_START = "9999-12-29";

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  const result = date.toISOString().slice(0, 10);
  if (date.getUTCFullYear() > 9999) return LAST_DAY;
  return result < FIRST_DAY ? FIRST_DAY : result;
}

/** The three days `?days=` asks for; a missing or invalid value starts at today. */
export function plannerWindow(param: string | null | undefined, today: string): PlannerWindow {
  const asked = param && isCalendarDay(param) ? param : today;
  const from = asked > LAST_START ? LAST_START : asked;
  const days = Array.from({ length: PLANNER_DAYS }, (_, i) => addDays(from, i));
  return { days, from, to: days[PLANNER_DAYS - 1] };
}

/** Where the planner opens from a month view: today in the current month, else the 1st. */
export function plannerStartFor(month: string, today: string): string {
  return today.startsWith(month) ? today : `${month}-01`;
}

export function shiftWindow(from: string, direction: -1 | 1): string {
  return addDays(from, direction * PLANNER_DAYS);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function snapMinutes(minutes: number): number {
  return clamp(Math.round(minutes / SLOT_MINUTES) * SLOT_MINUTES, 0, DAY_MINUTES);
}

/** Minutes from `day` 00:00 to the wall-clock `value`; the next day's T00:00 is 1440. */
export function toMinutes(value: string, day: string): number {
  return (Date.parse(`${value}:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 60_000;
}

export function fromMinutes(day: string, minutes: number): string {
  if (minutes >= DAY_MINUTES)
    return fromMinutes(nextMidnight(`${day}T00:00`).slice(0, 10), minutes - DAY_MINUTES);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${day}T${hh}:${mm}`;
}

export function minutesToPx(minutes: number): number {
  return (minutes * HOUR_PX) / 60;
}

export function pxToMinutes(px: number): number {
  return (px * 60) / HOUR_PX;
}

function slotLength(slot: Slot): number {
  return (
    toMinutes(slot.end, slot.start.slice(0, 10)) - toMinutes(slot.start, slot.start.slice(0, 10))
  );
}

/**
 * Moves a slot to `day` at the snapped start, keeping its length. One that ended by midnight still
 * does; one that runs overnight may go on doing so.
 */
export function moveSlot(slot: Slot, day: string, startMinutes: number): Slot {
  const length = slotLength(slot);
  const latest = runsOvernight(slot) ? DAY_MINUTES - SLOT_MINUTES : DAY_MINUTES - length;
  const start = clamp(snapMinutes(startMinutes), 0, latest);
  return { start: fromMinutes(day, start), end: fromMinutes(day, start + length) };
}

/**
 * Moves a slot's end to the snapped minute, at least one slot after its start: by midnight, or
 * within a day of the start for a slot that already runs overnight.
 */
export function resizeSlot(slot: Slot, endMinutes: number): Slot {
  const day = slot.start.slice(0, 10);
  const start = toMinutes(slot.start, day);
  const latest = runsOvernight(slot) ? start + DAY_MINUTES - SLOT_MINUTES : DAY_MINUTES;
  const snapped = Math.round(endMinutes / SLOT_MINUTES) * SLOT_MINUTES;
  const end = clamp(Math.max(snapped, start + SLOT_MINUTES), 0, latest);
  return { start: slot.start, end: fromMinutes(day, end) };
}

/** A slot typed as day + "HH:MM" times; an end the start has passed is the next day's (`slotEnd`). */
export function typedSlot(
  day: string,
  start: string,
  end: string,
  clock?: SlotClock,
): Slot & { problem: SlotProblem | null } {
  const from = `${day}T${start}`;
  const to = slotEnd(from, end);
  return { start: from, end: to, problem: slotProblem(from, to, clock) };
}

/** A slot's end time as shown, saying so when it falls on the next day. */
export function slotEndText(slot: Slot): string {
  const time = slot.end.slice(11, 16);
  return runsOvernight(slot) ? messages.todoItems.planner.nextDay(time) : time;
}

export function slotTimes(slot: Slot): string {
  return `${slot.start.slice(11, 16)}-${slotEndText(slot)}`;
}

/** The part of a slot that falls on `day`, in minutes from its 00:00; null when none does. */
export function daySpan(slot: Slot, day: string): { top: number; bottom: number } | null {
  if (slot.start >= nextMidnight(`${day}T00:00`) || slot.end <= `${day}T00:00`) return null;
  return {
    top: Math.max(toMinutes(slot.start, day), 0),
    bottom: Math.min(toMinutes(slot.end, day), DAY_MINUTES),
  };
}

/** True on the day a slot ends, where its bottom edge is; midnight closes the day before it. */
function endsOn(slot: Slot, day: string): boolean {
  return slot.end > `${day}T00:00` && slot.end <= nextMidnight(`${day}T00:00`);
}

export function slotText(slot: Slot): string {
  return `${slot.start.slice(0, 10)} ${slotTimes(slot)}`;
}

export interface PlacedEntry<T> {
  entry: T;
  top: number;
  bottom: number;
  column: number;
  columns: number;
  /** Which run of touching-in-time entries it belongs to, counted from the top of the day. */
  group: number;
  /** How many other entries share some of its time. */
  overlaps: number;
  /** The entry's end is on this day, so its bottom edge here is the one to drag. */
  ends: boolean;
}

/**
 * The day's entries with their minutes and side-by-side columns where they overlap. An entry that
 * runs past midnight has a part on each of its days. Overlaps are allowed everywhere; this only decides where each block sits so every one stays visible.
 */
export function layoutDay<T extends Slot>(entries: readonly T[], day: string): PlacedEntry<T>[] {
  const placed: PlacedEntry<T>[] = entries
    .flatMap((entry) => {
      const span = daySpan(entry, day);
      if (!span) return [];
      return [
        { entry, ...span, column: 0, columns: 1, group: 0, overlaps: 0, ends: endsOn(entry, day) },
      ];
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

  let group: typeof placed = [];
  let columnEnds: number[] = [];
  let groupEnd = -1;
  let groupIndex = -1;
  const close = () => group.forEach((item) => (item.columns = columnEnds.length));

  for (const item of placed) {
    if (item.top >= groupEnd) {
      close();
      group = [];
      columnEnds = [];
      groupIndex += 1;
    }
    const free = columnEnds.findIndex((end) => end <= item.top);
    item.column = free === -1 ? columnEnds.length : free;
    item.group = groupIndex;
    columnEnds[item.column] = item.bottom;
    for (const other of group) {
      if (other.bottom > item.top && item.bottom > other.top) {
        other.overlaps += 1;
        item.overlaps += 1;
      }
    }
    group.push(item);
    groupEnd = Math.max(groupEnd, item.bottom);
  }
  close();
  return placed;
}

/**
 * How near a block's bottom edge a press still counts as reaching for it, rather than for the grid:
 * as far below the edge as the strip that stretches it reaches above it.
 */
export const GRAB_PX = 12;

/** How tall the strip a block is stretched by is at most. */
export const GRIP_PX = 12;

/**
 * The stretch strip at the bottom of a block that tall: wide enough to aim at, and never more
 * than a third of a short block, so there is always room left to take hold of it and move it.
 */
export function gripHeight(blockPx: number): number {
  return Math.max(4, Math.min(GRIP_PX, blockPx / 3));
}

/**
 * The block whose bottom edge a press is reaching for: the nearest one it has just missed,
 * so a press a few pixels low stretches that block instead of drawing a new one under it.
 */
export function edgeGrabbed<T extends Slot>(
  entries: readonly T[],
  day: string,
  minutes: number,
): T | undefined {
  const reach = pxToMinutes(GRAB_PX);
  return entries
    .filter((entry) => endsOn(entry, day))
    .map((entry) => ({ entry, past: minutes - toMinutes(entry.end, day) }))
    .filter(({ past }) => past >= 0 && past <= reach)
    .sort((a, b) => a.past - b.past)[0]?.entry;
}

/** A to-do's planner slot from the wall-clock dates a list row carries; null until it is placed. */
export function slotOf(start: Date | null, end: Date | null): Slot | null {
  if (!start || !end) return null;
  return { start: start.toISOString().slice(0, 16), end: end.toISOString().slice(0, 16) };
}

export type PlannerBlock = PlannerEntry & {
  /** Set on a repeat of a booked series: the occurrence it stands for. */
  occursAt?: string;
};

/** A to-do dragged onto the planner; `until` is the version its confirmed booking was saved at. */
export interface HeldEntry<T> {
  entry: T;
  until?: number;
}

/**
 * The planner's entries plus every block the grid is holding — one dragged onto a time, one just
 * typed into a slot — until the server's entries carry it, so a block never blinks out between
 * the save and the refresh. A confirmed block is let go sooner when the to-do list comes back
 * with it already at that version: the refresh has landed and the grid is not going to show it.
 */
export function withHeld<T extends { todoItemId: number }>(
  entries: readonly T[],
  unplaced: readonly { todoItemId: number; rowVer: number }[],
  held: readonly HeldEntry<T>[],
): T[] {
  const placed = new Set(entries.map((entry) => entry.todoItemId));
  const waiting = held.filter(({ entry, until }) => {
    if (placed.has(entry.todoItemId)) return false;
    if (until === undefined) return true;
    const todo = unplaced.find((item) => item.todoItemId === entry.todoItemId);
    return todo === undefined || todo.rowVer < until;
  });
  return [...entries, ...waiting.map(({ entry }) => entry)];
}

/**
 * The blocks the grid is still holding, once the server's own lists have been read again. A block
 * the entries now carry, or one the to-do list carries at the version its booking was saved at,
 * has landed: the grid lets go of it there and then.
 *
 * Letting go matters as much as holding on. A to-do someone else has deleted goes missing from
 * both lists exactly the way a save still on its way does, so a block held past its arrival
 * would be put back on the grid as a task that answers an edit with nothing found.
 *
 * `scopeChanged` says the grid is now showing another project's work. Every block being held was
 * put there under the project just left, so none of them belongs on this grid and all are let
 * go. The lists cannot be asked instead: a block missing from both of them reads the same
 * whether its booking has not come back yet or the project it belongs to is no longer shown.
 */
export function retireHeld<T extends { todoItemId: number }>(
  entries: readonly T[],
  unplaced: readonly { todoItemId: number; rowVer: number }[],
  held: Readonly<Record<number, HeldEntry<T>>>,
  { scopeChanged = false }: { scopeChanged?: boolean } = {},
): Record<number, HeldEntry<T>> {
  if (scopeChanged) {
    const none: Record<number, HeldEntry<T>> = {};
    return Object.keys(held).length === 0 ? (held as Record<number, HeldEntry<T>>) : none;
  }
  const placed = new Set(entries.map((entry) => entry.todoItemId));
  const kept: Record<number, HeldEntry<T>> = {};
  let letGo = false;
  for (const [key, one] of Object.entries(held)) {
    const todo = unplaced.find((item) => item.todoItemId === one.entry.todoItemId);
    const carried =
      placed.has(one.entry.todoItemId) ||
      (one.until !== undefined && todo !== undefined && todo.rowVer >= one.until);
    if (carried) letGo = true;
    else kept[Number(key)] = one;
  }
  return letGo ? kept : (held as Record<number, HeldEntry<T>>);
}

const minutesBetween = (slot: Slot) =>
  (Date.parse(`${slot.end}:00Z`) - Date.parse(`${slot.start}:00Z`)) / 60_000;

/**
 * A booked series' repeats in the window, each at the booked time of day (an hourly
 * series at its own time) and as long as the booking. The booked occurrence keeps the real block.
 */
export function plannerRepeats(entries: readonly CalendarEntry[]): PlannerBlock[] {
  return entries.flatMap((entry) => {
    const { todo, occurrence } = entry;
    const slot = todo.slot;
    if (!occurrence || occurrence.isSkipped || !slot) return [];
    const start = `${entry.day}T${entry.time ?? slot.start.slice(11, 16)}`;
    if (start === slot.start) return [];
    const end = fromMinutes(entry.day, toMinutes(start, entry.day) + minutesBetween(slot));
    return [
      {
        todoItemId: todo.todoItemId,
        projectId: todo.projectId,
        projectName: todo.projectName,
        title: todo.title ?? "",
        startDate: todo.startDate,
        dueDate: occurrence.dueDate ?? todo.dueDate,
        priority: todo.priority,
        status: entry.status,
        assignee: todo.assignee,
        assigneePersonId: todo.assigneePersonId,
        rowVer: todo.rowVer,
        actorAccess: todo.actorAccess,
        start,
        end,
        occursAt: occurrence.occursAt,
      },
    ];
  });
}
