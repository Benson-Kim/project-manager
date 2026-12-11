import { describe, expect, it } from "vitest";
import {
  customSnoozeMinutes,
  MAX_SNOOZE_MINUTES,
  minutesUntil,
  snoozeTargets,
} from "../reminder-draft";

describe("snooze popover times", () => {
  it("counts to tomorrow 09:00 from the browser's wall clock", () => {
    expect(minutesUntil("2026-12-11T16:30:00", 1)).toBe(16 * 60 + 30);
  });

  it("next Monday is the coming one, a week on when today is Monday", () => {
    // 2026-12-11 is a Friday: Monday 14th 09:00.
    expect(snoozeTargets("2026-12-11T09:00:00").nextMonday).toBe(3 * 1440);
    // 2026-12-14 is a Monday: Monday 21st.
    expect(snoozeTargets("2026-12-14T09:00:00").nextMonday).toBe(7 * 1440);
    // Sunday: the next day.
    expect(snoozeTargets("2026-12-13T21:00:00").nextMonday).toBe(12 * 60);
  });

  it("turns a custom length into minutes, within 1 minute to 30 days", () => {
    expect(customSnoozeMinutes("2.5", "hours")).toBe(150);
    expect(customSnoozeMinutes("3", "days")).toBe(4320);
    expect(customSnoozeMinutes("45", "minutes")).toBe(45);
    expect(customSnoozeMinutes("30", "days")).toBe(MAX_SNOOZE_MINUTES);
    for (const bad of ["", "0", "-1", "abc", "31"])
      expect(customSnoozeMinutes(bad, bad === "31" ? "days" : "hours")).toBeNull();
  });
});
