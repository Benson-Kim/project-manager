import { describe, expect, it } from "vitest";
import { escapeText, foldLine } from "@/modules/calendar-sync/ics";
import { projectIcsCalendar } from "../ics";
import type { CalendarItem } from "../schemas/project-calendar";

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  kind: "milestone",
  id: 7,
  title: "Go live",
  startDate: "2026-12-14",
  endDate: "2026-12-14",
  startsAt: null,
  endsAt: null,
  allDay: true,
  status: null,
  visibility: "Shared",
  ...over,
});

const octets = (line: string) => Buffer.byteLength(line, "utf8");

describe("escapeText", () => {
  it("escapes backslash first, then semicolon, comma and every kind of line break", () => {
    expect(escapeText("a\\b;c,d")).toBe("a\\\\b\\;c\\,d");
    expect(escapeText("one\r\ntwo\rthree\nfour")).toBe("one\\ntwo\\nthree\\nfour");
    expect(escapeText("\\n")).toBe("\\\\n");
  });

  it("leaves a colon and plain text alone", () => {
    expect(escapeText("Phase 2: design")).toBe("Phase 2: design");
  });
});

describe("foldLine", () => {
  it("keeps a line of 75 octets whole", () => {
    const line = "x".repeat(75);
    expect(foldLine(line)).toBe(line);
  });

  it("folds longer lines with CRLF and a space, no physical line over 75 octets", () => {
    const line = `SUMMARY:${"y".repeat(200)}`;
    const folded = foldLine(line);
    const physical = folded.split("\r\n");
    expect(physical.length).toBeGreaterThan(1);
    for (const part of physical) expect(octets(part)).toBeLessThanOrEqual(75);
    for (const part of physical.slice(1)) expect(part.startsWith(" ")).toBe(true);
    expect(physical.map((p, i) => (i === 0 ? p : p.slice(1))).join("")).toBe(line);
  });

  it("counts octets, not characters, and never splits a multi-byte character", () => {
    const line = `SUMMARY:${"é".repeat(60)}${"😀".repeat(10)}`;
    const physical = foldLine(line).split("\r\n");
    for (const part of physical) {
      expect(octets(part)).toBeLessThanOrEqual(75);
      expect(part).not.toContain("\uFFFD");
    }
    expect(physical.map((p, i) => (i === 0 ? p : p.slice(1))).join("")).toBe(line);
  });
});

describe("projectIcsCalendar", () => {
  const now = new Date(Date.UTC(2026, 11, 10, 8, 30, 0));

  it("writes CRLF lines, an all-day item as DATE with an exclusive end, and escaped text", () => {
    const ics = projectIcsCalendar({
      name: "Alpha; phase 1",
      projectId: 9,
      items: [item({ title: "Sign-off, board", endDate: "2026-12-15" })],
      timeZone: "Africa/Nairobi",
      now,
    });
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const lines = ics.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("X-WR-CALNAME:Alpha\\; phase 1");
    expect(lines).toContain("DTSTART;VALUE=DATE:20261214");
    expect(lines).toContain("DTEND;VALUE=DATE:20261216");
    expect(lines.some((l) => l.startsWith("SUMMARY:") && l.includes("Sign-off\\, board"))).toBe(
      true,
    );
    expect(lines).toContain("UID:milestone-7-2026-12-14-p9@project-calendar");
  });

  it("writes a timed item as an instant in the reader's zone, never marking them busy", () => {
    const ics = projectIcsCalendar({
      name: "Alpha",
      projectId: 9,
      items: [
        item({
          kind: "meeting",
          id: 3,
          allDay: false,
          startsAt: "2026-12-14T10:00",
          endsAt: "2026-12-14T11:30",
        }),
      ],
      timeZone: "Africa/Nairobi",
      now,
    });
    expect(ics).toContain("DTSTART:20261214T070000Z\r\n");
    expect(ics).toContain("DTEND:20261214T083000Z\r\n");
    expect(ics).toContain("TRANSP:TRANSPARENT\r\n");
    expect(ics).toContain("PRODID:-//Modulus//Project calendar//EN\r\n");
  });
});
