import { describe, expect, it } from "vitest";
import { datesText } from "../components/gantt-dates";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("the dates a Gantt card shows", () => {
  it.each([
    ["2026-12-01", "2026-12-04", "2026-12-01 – 2026-12-04"],
    ["2026-12-01", "2026-12-01", "2026-12-01"],
    ["2026-12-01", null, "Starts 2026-12-01"],
    [null, "2026-12-04", "Due 2026-12-04"],
    [null, null, "No dates"],
  ])("from %s to %s", (start, end, expected) => {
    expect(datesText(start ? day(start) : null, end ? day(end) : null)).toBe(expected);
  });
});
