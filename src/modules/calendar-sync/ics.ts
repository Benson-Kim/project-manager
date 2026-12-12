/**
 * iCalendar (RFC 5545) text for the to-dos a calendar app shows (ADR-0086 §2.1): a download, or the
 * private subscription link. Events only; no RRULE (repeats arrive one event per occurrence, §2.3).
 * Timed events are written in "floating" local time, the wall-clock times the planner stores.
 */

/** A whole day, "YYYY-MM-DD"; or a wall-clock span, "YYYY-MM-DDTHH:MM". */
export type IcsWhen = { kind: "day"; day: string } | { kind: "time"; start: string; end: string };

export interface IcsEvent {
  /** Stable across exports, so a re-import or a refresh updates the event instead of adding one. */
  uid: string;
  title: string;
  when: IcsWhen;
  description: string | null;
  url: string | null;
}

export interface IcsCalendar {
  name: string;
  events: readonly IcsEvent[];
  now: Date;
  /** How often a subscribed calendar should come back for changes; omitted for a download. */
  refreshMinutes?: number;
}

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

const compactDay = (day: string) => day.replace(/-/g, "");
const compactTime = (at: string) =>
  `${at.slice(0, 10).replace(/-/g, "")}T${at.slice(11, 13)}${at.slice(14, 16)}00`;
const utcStamp = (at: Date) =>
  at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** The day after `day`: an all-day event's DTEND is exclusive. */
export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function eventLines(event: IcsEvent, stamp: string): string[] {
  const lines = ["BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${stamp}`];
  if (event.when.kind === "day") {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDay(event.when.day)}`,
      `DTEND;VALUE=DATE:${compactDay(nextDay(event.when.day))}`,
      "TRANSP:TRANSPARENT",
    );
  } else {
    lines.push(`DTSTART:${compactTime(event.when.start)}`, `DTEND:${compactTime(event.when.end)}`);
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push("END:VEVENT");
  return lines;
}

/** The whole calendar file, CRLF line ends, folded. */
export function icsCalendar({ name, events, now, refreshMinutes }: IcsCalendar): string {
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Modulus//To-dos//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    `NAME:${escapeText(name)}`,
  ];
  if (refreshMinutes !== undefined)
    lines.push(
      `REFRESH-INTERVAL;VALUE=DURATION:PT${refreshMinutes}M`,
      `X-PUBLISHED-TTL:PT${refreshMinutes}M`,
    );
  for (const event of events) lines.push(...eventLines(event, stamp));
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}
