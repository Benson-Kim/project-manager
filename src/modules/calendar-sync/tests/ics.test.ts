import { describe, expect, it } from "vitest";
import { escapeText, foldLine, icsCalendar, nextDay } from "../ics";

const NOW = new Date("2026-12-11T09:30:15.123Z");
const octets = (s: string) => new TextEncoder().encode(s).length;

describe("escapeText", () => {
  it("escapes backslash, semicolon, comma and line breaks", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });

  it("leaves plain text alone", () => {
    expect(escapeText("Pour slab: level 2")).toBe("Pour slab: level 2");
  });
});

describe("foldLine", () => {
  it("leaves a line of 75 octets whole", () => {
    const line = "x".repeat(75);
    expect(foldLine(line)).toBe(line);
  });

  it("folds a long line into pieces of at most 75 octets, each continuation after a space", () => {
    const folded = foldLine("SUMMARY:" + "y".repeat(200));
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(parts.every((p) => octets(p) <= 75)).toBe(true);
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join("")).toBe(
      "SUMMARY:" + "y".repeat(200),
    );
  });

  it("never splits a multi-byte character", () => {
    const line = "SUMMARY:" + "é".repeat(60);
    const parts = foldLine(line).split("\r\n");
    expect(parts.every((p) => octets(p) <= 75)).toBe(true);
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join("")).toBe(line);
  });
});

describe("nextDay", () => {
  it("crosses month and year ends", () => {
    expect(nextDay("2026-02-28")).toBe("2026-03-01");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
  });
});

describe("icsCalendar", () => {
  it("writes a calendar with an all-day and a timed event, CRLF line ends", () => {
    const text = icsCalendar({
      name: "Modulus to-dos",
      product: "To-dos",
      timeZone: "Africa/Nairobi",
      now: NOW,
      events: [
        {
          uid: "todo-4@modulus",
          title: "Inspect, then sign",
          when: { kind: "day", day: "2026-12-14" },
          description: "Project: Bridge",
          url: "https://pm.example.com/todo?id=4",
        },
        {
          uid: "todo-5@modulus",
          title: "Site walk",
          when: { kind: "time", start: "2026-12-15T09:00", end: "2026-12-15T10:30" },
          description: null,
          url: null,
        },
      ],
    });
    expect(text.endsWith("\r\n")).toBe(true);
    const lines = text.split("\r\n");
    expect(lines.slice(0, 7)).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Modulus//To-dos//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Modulus to-dos",
      "NAME:Modulus to-dos",
    ]);
    expect(lines).toContain("X-WR-TIMEZONE:Africa/Nairobi");
    expect(lines).toContain("DTSTAMP:20261211T093015Z");
    expect(lines).toContain("DTSTART;VALUE=DATE:20261214");
    expect(lines).toContain("DTEND;VALUE=DATE:20261215");
    expect(lines).toContain("TRANSP:TRANSPARENT");
    expect(lines).toContain("SUMMARY:Inspect\\, then sign");
    expect(lines).toContain("URL:https://pm.example.com/todo?id=4");
    expect(lines).toContain("DTSTART:20261215T060000Z");
    expect(lines).toContain("DTEND:20261215T073000Z");
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(lines.at(-2)).toBe("END:VCALENDAR");
    expect(text).not.toContain("REFRESH-INTERVAL");
  });

  it("asks a subscribed calendar to come back on the refresh interval", () => {
    const text = icsCalendar({
      name: "x",
      product: "To-dos",
      timeZone: "UTC",
      now: NOW,
      events: [],
      refreshMinutes: 60,
    });
    expect(text).toContain("REFRESH-INTERVAL;VALUE=DURATION:PT60M\r\n");
    expect(text).toContain("X-PUBLISHED-TTL:PT60M\r\n");
  });

  it("keeps 09:00 at 09:00 for its reader on both sides of a clock change", () => {
    const at = (day: string) => ({
      uid: `todo-5-${day}@modulus`,
      title: "Stand-up",
      when: { kind: "time" as const, start: `${day}T09:00`, end: `${day}T09:30` },
      description: null,
      url: null,
    });
    const text = icsCalendar({
      name: "x",
      product: "To-dos",
      timeZone: "Europe/London",
      now: NOW,
      events: [at("2027-03-26"), at("2027-03-29")],
    });
    expect(text).toContain("DTSTART:20270326T090000Z\r\n");
    expect(text).toContain("DTSTART:20270329T080000Z\r\n");
  });
});
