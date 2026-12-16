import { todoItems } from "@/lib/messages/todos";
import { userNow } from "@/lib/not-past";
import {
  DAY_MINUTES,
  SLOT_MINUTES,
  fromMinutes,
  pxToMinutes,
  toMinutes,
  typedSlot,
  type PlannerBlock as PlannerEntry,
  type Slot,
} from "../planner";
import { slotProblemMessage } from "../schemas/todo-schedule";

const P = todoItems.planner;

export const DRAG_TYPE = "application/x-planner-todo";
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const HOURS = Array.from({ length: 23 }, (_, i) => i + 1);
/** How long after a block opens a press on the grid still counts as part of opening it. */
export const OPENING_PRESS_MS = 400;
export const QUARTERS = Array.from({ length: DAY_MINUTES / SLOT_MINUTES }, (_, i) => i);
export const MIN_BLOCK_HEIGHT = 24;

export const navButton =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-line px-3 text-sm text-ink hover:bg-surface-raised disabled:opacity-50";
export const accentButton =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-accent/40 bg-accent-soft px-3 text-sm font-medium text-accent disabled:opacity-50";
/** The planner header's day fields and its to-do panel toggle, in the bar's 32 px row. */
export const headerField =
  "h-8 rounded-md border border-line bg-surface px-2 text-xs tabular-nums text-ink";
export const toggleButton =
  "inline-flex h-8 items-center justify-center rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-raised";
export const fieldClass = "min-h-11 rounded-md border border-line bg-surface px-2 text-sm text-ink";
export const labelClass = "flex flex-col gap-1 text-xs text-ink-muted";
export const columnsClass = "grid grid-cols-[3.5rem_repeat(3,minmax(0,1fr))]";

export interface Draft {
  day: string;
  start: string;
  end: string;
}

/** A block as the forms hold it: its slot typed as a day and two times, and its title. */
export type Edit = Draft & { title: string };

export function hhmm(day: string, minutes: number): string {
  return fromMinutes(day, minutes).slice(11, 16);
}

export function draftAt(day: string, minutes: number): Draft {
  return { day, start: hhmm(day, minutes), end: hhmm(day, minutes + 60) };
}

export function draftOf(entry: PlannerEntry): Edit {
  const day = entry.start.slice(0, 10);
  return {
    title: entry.title,
    day,
    start: entry.start.slice(11, 16),
    end: hhmm(day, toMinutes(entry.end, day)),
  };
}

export function draftSpan(draft: Draft): { top: number; bottom: number } | null {
  if (!TIME.test(draft.start) || !TIME.test(draft.end)) return null;
  const top = toMinutes(`${draft.day}T${draft.start}`, draft.day);
  const bottom =
    draft.end === "00:00" ? DAY_MINUTES : toMinutes(`${draft.day}T${draft.end}`, draft.day);
  return bottom > top ? { top, bottom } : null;
}

export function readDraft(draft: Draft, startWas?: string): { slot: Slot } | { problem: string } {
  if (!TIME.test(draft.start) || !TIME.test(draft.end)) return { problem: P.timeFormat };
  const slot = typedSlot(draft.day, draft.start, draft.end, { now: userNow(null), startWas });
  return slot.problem ? { problem: slotProblemMessage(slot.problem, slot.start) } : { slot };
}

export function minuteAt(clientY: number, column: HTMLElement): number {
  const minutes = pxToMinutes(clientY - column.getBoundingClientRect().top);
  const slot = Math.floor(minutes / SLOT_MINUTES) * SLOT_MINUTES;
  return Math.min(Math.max(slot, 0), DAY_MINUTES - SLOT_MINUTES);
}
