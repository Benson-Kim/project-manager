import { describe, expect, it } from "vitest";
import { isCalendarDay } from "../day-input";

describe("isCalendarDay", () => {
  it("accepts a real day inside what a SQL DATE stores", () => {
    for (const day of ["2026-12-01", "2024-02-29", "0001-01-01", "9999-12-31"]) {
      expect(isCalendarDay(day), day).toBe(true);
    }
  });

  it("refuses every layout Date.parse would guess at", () => {
    for (const odd of [
      "2099/03/05",
      "Mar 5 2099 10:00 PST",
      "5 March 2099",
      "2099-03-05T23:30:00+14:00",
      "2099-03-05T00:00",
      "20990305",
      "2099-3-5",
      " 2099-03-05",
      "",
    ]) {
      expect(isCalendarDay(odd), odd).toBe(false);
    }
  });

  it("refuses a day that does not exist and one outside the DATE range", () => {
    for (const odd of [
      "2026-02-30",
      "2025-02-29",
      "2026-13-01",
      "2026-00-10",
      "0000-01-01",
      "10000-01-01",
      "+275760-09-13",
      "-000001-01-01",
    ]) {
      expect(isCalendarDay(odd), odd).toBe(false);
    }
  });
});
