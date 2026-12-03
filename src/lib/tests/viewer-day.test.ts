import { describe, expect, it } from "vitest";
import { dayInZone } from "../local-time";
import { parseViewerTimeZone } from "../viewer-day";
import { calendarMonth } from "@/modules/todo-items/calendar";

/**
 * X1: the calendar sat on the server's UTC day, so a viewer at UTC-5 after 19:00 saw the "today"
 * ring on tomorrow. The rule is ADR-0077: the calendar day is the viewer's local day.
 */
describe("the viewer's calendar day", () => {
  // 2026-11-27 19:11 in Toronto (UTC-5) — the client's own case. UTC is already the 28th.
  const clientEvening = new Date("2026-11-28T00:11:00Z");

  it("keeps a viewer at UTC-5 on their own day when UTC has moved on", () => {
    expect(clientEvening.toISOString().slice(0, 10)).toBe("2026-11-28");
    expect(dayInZone("America/Toronto", clientEvening)).toBe("2026-11-27");
  });

  it("moves a viewer at UTC+3 onto the next day before UTC gets there", () => {
    // 2026-11-28 01:30 in Nairobi (UTC+3) — the dev machine's zone, where UTC is still the 27th.
    const nairobiAfterMidnight = new Date("2026-11-27T22:30:00Z");
    expect(nairobiAfterMidnight.toISOString().slice(0, 10)).toBe("2026-11-27");
    expect(dayInZone("Africa/Nairobi", nairobiAfterMidnight)).toBe("2026-11-28");
  });

  it("agrees with UTC in the middle of the UTC day", () => {
    const midday = new Date("2026-11-27T12:00:00Z");
    expect(dayInZone("America/Toronto", midday)).toBe("2026-11-27");
    expect(dayInZone("Africa/Nairobi", midday)).toBe("2026-11-27");
    expect(dayInZone("UTC", midday)).toBe("2026-11-27");
  });

  it("falls back to the server's UTC day when no zone is known", () => {
    expect(dayInZone(null, clientEvening)).toBe("2026-11-28");
    expect(dayInZone(undefined, clientEvening)).toBe("2026-11-28");
    expect(dayInZone("Not/AZone", clientEvening)).toBe("2026-11-28");
  });

  it("opens the month the viewer is in, not the month UTC is in", () => {
    // 2026-11-30 20:00 in Toronto: UTC is already December.
    const monthEnd = new Date("2026-12-01T01:00:00Z");
    expect(calendarMonth(undefined, monthEnd.toISOString().slice(0, 10))).toBe("2026-12");
    expect(calendarMonth(undefined, dayInZone("America/Toronto", monthEnd))).toBe("2026-11");
  });

  it("leaves a month the viewer typed alone", () => {
    expect(calendarMonth("2026-03", dayInZone("America/Toronto", clientEvening))).toBe("2026-03");
  });
});

describe("the time-zone cookie is viewer-controlled input", () => {
  it("takes a real zone, encoded or not", () => {
    expect(parseViewerTimeZone("America/Toronto")).toBe("America/Toronto");
    expect(parseViewerTimeZone(encodeURIComponent("Africa/Nairobi"))).toBe("Africa/Nairobi");
    expect(parseViewerTimeZone("UTC")).toBe("UTC");
  });

  it("refuses anything that is not one", () => {
    expect(parseViewerTimeZone(undefined)).toBeNull();
    expect(parseViewerTimeZone("")).toBeNull();
    expect(parseViewerTimeZone("Not/AZone")).toBeNull();
    expect(parseViewerTimeZone("America/Toronto; drop")).toBeNull();
    expect(parseViewerTimeZone("<script>")).toBeNull();
    expect(parseViewerTimeZone("A".repeat(65))).toBeNull();
  });
});
