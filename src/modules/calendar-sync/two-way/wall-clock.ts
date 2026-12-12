import { isValidTimeZone, wallClockInZone } from "@/lib/local-time";
import { CalendarError } from "./calendar-port";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

function wallOf(instantMs: number, timeZone: string): string {
  const wall = wallClockInZone(timeZone, new Date(instantMs));
  if (!wall) throw new CalendarError("rejected", "The time zone is not recognised.");
  return wall.toISOString().slice(0, 16);
}

const wallMs = (wall: string) => Date.parse(`${wall}:00Z`);

function offsetAt(instantMs: number, timeZone: string): number {
  const minute = Math.floor(instantMs / MINUTE_MS) * MINUTE_MS;
  return wallMs(wallOf(minute, timeZone)) - minute;
}

/**
 * The zone a calendar names. Some apps put a path in front of the zone name
 * ("/vendor/2005/America/New_York"), so the longest known trailing name wins.
 */
export function knownTimeZone(name: string): string | null {
  const parts = name.trim().split("/");
  for (let start = 0; start < parts.length; start += 1) {
    const candidate = parts.slice(start).join("/");
    if (candidate && isValidTimeZone(candidate)) return candidate;
  }
  return null;
}

/** The wall-clock minute (YYYY-MM-DDTHH:mm) an instant shows in the zone. */
export function instantToWall(instant: string, timeZone: string): string {
  const at = Date.parse(instant);
  if (Number.isNaN(at))
    throw new CalendarError("unavailable", "The calendar sent an unreadable time.");
  return wallOf(at, timeZone);
}

/**
 * The UTC instant of a wall-clock minute in the zone. A minute shown twice when the clocks go back
 * takes the earlier instant. A minute skipped when they go forward keeps the offset from before the
 * change, so it lands later by the size of the jump.
 */
export function wallToInstant(wall: string, timeZone: string): string {
  const minute = WALL.test(wall) ? wall.slice(0, 16) : "";
  const target = wallMs(minute);
  if (Number.isNaN(target) || new Date(target).toISOString().slice(0, 16) !== minute) {
    throw new CalendarError("rejected", "The to-do time is not readable.");
  }
  const before = offsetAt(target - DAY_MS, timeZone);
  const after = offsetAt(target + DAY_MS, timeZone);
  const shown = [before, after]
    .map((offset) => target - offset)
    .filter((instant) => wallMs(wallOf(instant, timeZone)) === target);
  const instant = shown.length > 0 ? Math.min(...shown) : target - before;
  return new Date(instant).toISOString();
}
