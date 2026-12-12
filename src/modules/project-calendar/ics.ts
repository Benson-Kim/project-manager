import { messages } from "@/lib/messages";
import { addDays } from "@/modules/todo-items/planner";
import {
  calendarItemKey,
  calendarItemSlot,
  calendarItemTitle,
  type CalendarItem,
} from "./schemas/project-calendar";

/**
 * The one iCalendar (RFC 5545) writer: a project's dated items as VEVENTs. All-day items are
 * DATE values with an exclusive end; timed items are floating local times, the wall clock the
 * user typed, so a calendar app shows them at the same hour the project does.
 */

const CRLF = "\r\n";
const MAX_OCTETS = 75;

/** TEXT value escaping (RFC 5545 3.3.11): backslash first, then ; , and every line break. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * Content line folding (RFC 5545 3.1): no line longer than 75 octets; each continuation starts
 * with one space. A multi-byte character is never split across lines.
 */
export function foldIcsLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  let limit = MAX_OCTETS;
  for (const char of line) {
    const size = Buffer.byteLength(char, "utf8");
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
      limit = MAX_OCTETS - 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

const compactDay = (value: string) => value.replace(/-/g, "");

const compactWallClock = (value: string) =>
  `${compactDay(value.slice(0, 10))}T${value.slice(11, 13)}${value.slice(14, 16)}00`;

function utcStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export interface IcsCalendar {
  /** Shown as the calendar's name in the app that subscribes. */
  name: string;
  projectId: number;
  items: readonly CalendarItem[];
  /** When the file was written (DTSTAMP); passed in, never read here. */
  now: Date;
}

function eventLines(item: CalendarItem, projectId: number, stamp: string): string[] {
  const kindLabel = messages.projectCalendar.kinds[item.kind];
  const summary = `${kindLabel}: ${calendarItemTitle(item)}`;
  const slot = calendarItemSlot(item);
  const lines = [
    "BEGIN:VEVENT",
    `UID:${calendarItemKey(item)}-p${projectId}@project-calendar`,
    `DTSTAMP:${stamp}`,
  ];
  if (slot) {
    lines.push(`DTSTART:${compactWallClock(slot.start)}`, `DTEND:${compactWallClock(slot.end)}`);
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDay(item.startDate)}`,
      `DTEND;VALUE=DATE:${compactDay(addDays(item.endDate, 1))}`,
    );
  }
  lines.push(`SUMMARY:${escapeIcsText(summary)}`, `CATEGORIES:${escapeIcsText(kindLabel)}`);
  if (item.status) lines.push(`DESCRIPTION:${escapeIcsText(item.status)}`);
  lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  return lines;
}

export function buildIcsCalendar({ name, projectId, items, now }: IcsCalendar): string {
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${escapeIcsText(messages.app.name)}//Project calendar//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(name)}`,
    ...items.flatMap((item) => eventLines(item, projectId, stamp)),
    "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join(CRLF) + CRLF;
}
