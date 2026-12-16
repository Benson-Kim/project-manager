import { wallToInstant } from "./two-way/wall-clock";

/**
 * The one iCalendar (RFC 5545) writer (ADR-0086 §2.1): to-dos or a project's dated items, as a
 * download or a subscription link. Events only; no RRULE (repeats arrive one event per occurrence, §2.3).
 * The app stores wall-clock times. They are written as UTC instants in the reader's own zone: a time
 * with no zone is guessed by each calendar service, and 09:00 could show at another hour.
 */

/** A whole day, "YYYY-MM-DD"; or a wall-clock span, "YYYY-MM-DDTHH:MM". */
export type IcsWhen = { kind: "day"; day: string } | { kind: "time"; start: string; end: string };

export interface IcsEvent {
  /** Stable across exports, so a re-import or a refresh updates the event instead of adding one. */
  uid: string;
  title: string;
  when: IcsWhen;
  /** The last day of an all-day event longer than one day. */
  lastDay?: string;
  category?: string;
  /** A timed event marks its reader busy unless this is false; an all-day one never does. */
  marksBusy?: boolean;
  description: string | null;
  url: string | null;
}

export interface IcsCalendar {
  name: string;
  /** What made the file, for the PRODID line. */
  product: "To-dos" | "Project calendar";
  events: readonly IcsEvent[];
  /** The zone the events' wall-clock times mean. */
  timeZone: string;
  now: Date;
  /** How often a subscribed calendar should come back for changes; omitted for a download. */
  refreshMinutes?: number;
}

export const ICS_CONTENT_TYPE = "text/calendar; charset=utf-8";

const CRLF = "\r\n";
const MAX_OCTETS = 75;

/** Backslash, semicolon, comma and line breaks are escaped in TEXT values (RFC 5545 §3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Lines longer than 75 octets continue on the next line after a space (§3.1), never mid-character. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= MAX_OCTETS) return line;
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // Continuation lines start with a space, which counts toward their 75.
    const limit = parts.length === 0 ? MAX_OCTETS : MAX_OCTETS - 1;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

export const compactDay = (day: string) => day.replace(/-/g, "");
export const utcStamp = (at: Date) =>
  at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** The day after `day`: an all-day event's DTEND is exclusive. */
export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function eventLines(event: IcsEvent, stamp: string, timeZone: string): string[] {
  const lines = ["BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${stamp}`];
  if (event.when.kind === "day") {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDay(event.when.day)}`,
      `DTEND;VALUE=DATE:${compactDay(nextDay(event.lastDay ?? event.when.day))}`,
      "TRANSP:TRANSPARENT",
    );
  } else {
    const at = (wall: string) => utcStamp(new Date(wallToInstant(wall, timeZone)));
    lines.push(`DTSTART:${at(event.when.start)}`, `DTEND:${at(event.when.end)}`);
    if (event.marksBusy === false) lines.push("TRANSP:TRANSPARENT");
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.category) lines.push(`CATEGORIES:${escapeText(event.category)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push("END:VEVENT");
  return lines;
}

/** The whole calendar file, CRLF line ends, folded. */
export function icsCalendar({
  name,
  product,
  events,
  timeZone,
  now,
  refreshMinutes,
}: IcsCalendar): string {
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//Modulus//${product}//EN`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    `NAME:${escapeText(name)}`,
    `X-WR-TIMEZONE:${timeZone}`,
  ];
  if (refreshMinutes !== undefined)
    lines.push(
      `REFRESH-INTERVAL;VALUE=DURATION:PT${refreshMinutes}M`,
      `X-PUBLISHED-TTL:PT${refreshMinutes}M`,
    );
  for (const event of events) lines.push(...eventLines(event, stamp, timeZone));
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}
