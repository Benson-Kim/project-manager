import { describe, expect, it } from "vitest";
import {
  addWorkingDays,
  calendarFor,
  diffWorkingDays,
  EVERY_DAY,
  HOLIDAY_SLACK_DAYS,
  isWorkingDay,
  MODE_WORKWEEK_MASK,
  nextWorkingDate,
  nonWorkingRuns,
  shiftWorkingDays,
  workingDayDiff,
  workingSpanDays,
} from "../schemas/work-calendar";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const monFri = calendarFor("MonFri", MODE_WORKWEEK_MASK.MonFri, []);
const sunThu = calendarFor("SunThu", MODE_WORKWEEK_MASK.SunThu, []);

function isoPlus(iso: string, days: number) {
  return new Date(d(iso).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

describe("work calendar", () => {
  it("counts every day in Calendar mode and never reads holidays there", () => {
    const calendar = calendarFor("Calendar", 62, ["2026-01-12"]);
    expect(calendar.holidays.size).toBe(0);
    expect(isWorkingDay("2026-01-10", calendar)).toBe(true);
    expect(addWorkingDays("2026-01-09", 3, calendar)).toBe("2026-01-12");
    expect(diffWorkingDays("2026-01-09", "2026-01-12", calendar)).toBe(3);
    expect(diffWorkingDays("2026-01-12", "2026-01-09", EVERY_DAY)).toBe(-3);
  });

  it("works Monday to Friday", () => {
    expect(isWorkingDay("2026-01-09", monFri)).toBe(true);
    expect(isWorkingDay("2026-01-10", monFri)).toBe(false);
    expect(isWorkingDay("2026-01-11", monFri)).toBe(false);
    expect(addWorkingDays("2026-01-09", 1, monFri)).toBe("2026-01-12");
    expect(addWorkingDays("2026-01-05", 5, monFri)).toBe("2026-01-12");
    expect(addWorkingDays("2026-01-12", -1, monFri)).toBe("2026-01-09");
    expect(addWorkingDays("2026-01-10", 0, monFri)).toBe("2026-01-10");
    expect(diffWorkingDays("2026-01-09", "2026-01-12", monFri)).toBe(1);
    expect(diffWorkingDays("2026-01-12", "2026-01-09", monFri)).toBe(-1);
    expect(diffWorkingDays("2026-01-09", "2026-01-11", monFri)).toBe(0);
    expect(diffWorkingDays("2026-01-05", "2026-01-26", monFri)).toBe(15);
  });

  it("works Sunday to Thursday", () => {
    expect(isWorkingDay("2026-01-09", sunThu)).toBe(false);
    expect(isWorkingDay("2026-01-11", sunThu)).toBe(true);
    expect(addWorkingDays("2026-01-08", 1, sunThu)).toBe("2026-01-11");
    expect(diffWorkingDays("2026-01-08", "2026-01-11", sunThu)).toBe(1);
  });

  it("skips statutory holidays on working weekdays only", () => {
    const holiday = calendarFor("MonFri", 62, ["2026-01-12", "2026-01-17"]);
    expect(isWorkingDay("2026-01-12", holiday)).toBe(false);
    expect(addWorkingDays("2026-01-09", 1, holiday)).toBe("2026-01-13");
    expect(diffWorkingDays("2026-01-09", "2026-01-13", holiday)).toBe(1);
    expect(diffWorkingDays("2026-01-09", "2026-01-19", holiday)).toBe(5);
  });

  it("returns within its bound when no working day can be found", () => {
    const holidays = Array.from({ length: 4000 }, (_, i) => isoPlus("2026-01-01", i));
    const closed = calendarFor("MonFri", 62, holidays);
    expect(addWorkingDays("2026-01-01", 1, closed)).toBe(
      isoPlus("2026-01-01", 7 + HOLIDAY_SLACK_DAYS),
    );
    expect(addWorkingDays("2026-01-01", -2, closed)).not.toBe("2026-01-01");
  });

  it("adds back what it counts whenever the end is a working day", () => {
    const holiday = calendarFor("MonFri", 62, ["2026-02-02", "2026-02-16"]);
    for (const calendar of [EVERY_DAY, monFri, sunThu, holiday]) {
      for (let offset = -40; offset <= 40; offset += 1) {
        const end = isoPlus("2026-02-04", offset);
        if (!isWorkingDay(end, calendar)) continue;
        const days = diffWorkingDays("2026-02-04", end, calendar);
        expect(addWorkingDays("2026-02-04", days, calendar)).toBe(end);
      }
    }
  });

  it("refuses a mask outside the week and a malformed date", () => {
    expect(() => calendarFor("MonFri", 0, [])).toThrow(RangeError);
    expect(() => calendarFor("MonFri", 128, [])).toThrow(RangeError);
    expect(() => isWorkingDay("2026-1-5", monFri)).toThrow(RangeError);
  });

  it("gives the same answers over dates", () => {
    expect(shiftWorkingDays(d("2026-01-09"), 1, monFri)).toEqual(d("2026-01-12"));
    expect(workingDayDiff(d("2026-01-09"), d("2026-01-12"), monFri)).toBe(1);
    expect(workingSpanDays(d("2026-01-05"), d("2026-01-09"), monFri)).toBe(5);
    expect(workingSpanDays(d("2026-01-05"), d("2026-01-12"), monFri)).toBe(6);
    expect(workingSpanDays(d("2026-01-05"), d("2026-01-12"), EVERY_DAY)).toBe(8);
    expect(workingSpanDays(d("2026-01-12"), d("2026-01-05"), EVERY_DAY)).toBe(0);
    expect(nextWorkingDate(d("2026-01-10"), monFri)).toEqual(d("2026-01-12"));
    expect(nextWorkingDate(d("2026-01-09"), monFri)).toEqual(d("2026-01-09"));
  });

  it("lists the runs of non-working days to shade", () => {
    expect(nonWorkingRuns(d("2026-01-05"), d("2026-01-18"), monFri)).toEqual([
      { start: d("2026-01-10"), days: 2 },
      { start: d("2026-01-17"), days: 2 },
    ]);
    expect(nonWorkingRuns(d("2026-01-05"), d("2026-01-18"), EVERY_DAY)).toEqual([]);
  });
});
