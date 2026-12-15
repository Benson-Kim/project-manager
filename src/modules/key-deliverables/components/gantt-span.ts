import { addDays, dayDiff } from "../schemas/wbs";
import {
  EVERY_DAY,
  shiftWorkingDays,
  workingDayDiff,
  type WorkCalendar,
} from "../schemas/work-calendar";

/** An item's first and last day. */
export interface Span {
  start: Date;
  end: Date;
}

/** What a drag or an arrow key changes: the whole span, or one of its ends. */
export type DragMode = "move" | "start" | "end";

/**
 * The span moved, or one end moved, by whole working days on the project's calendar (every day
 * in Calendar mode), so a move keeps the working days the span covers; an end never passes the
 * other.
 */
export function shifted(
  span: Span,
  mode: DragMode,
  days: number,
  calendar: WorkCalendar = EVERY_DAY,
): Span {
  const by = (date: Date) => shiftWorkingDays(date, days, calendar);
  if (mode === "move") return { start: by(span.start), end: by(span.end) };
  if (mode === "start") {
    const start = by(span.start);
    return { start: dayDiff(start, span.end) < 0 ? span.end : start, end: span.end };
  }
  const end = by(span.end);
  return { start: span.start, end: dayDiff(span.start, end) < 0 ? span.start : end };
}

/**
 * The working days a pointer moved the dragged end by, from the calendar days it travelled: a drop
 * on a non-working day counts up to the working day before it.
 */
export function draggedWorkingDays(
  span: Span,
  mode: DragMode,
  calendarDays: number,
  calendar: WorkCalendar = EVERY_DAY,
): number {
  const anchor = mode === "end" ? span.end : span.start;
  return workingDayDiff(anchor, addDays(anchor, calendarDays), calendar);
}
