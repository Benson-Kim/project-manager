import { describe, expect, it } from "vitest";
import {
  reminderAt,
  snoozeLabel,
  snoozeLabels,
  snoozeMinutesOf,
  snoozeStored,
} from "../reminder-draft";

describe("the Reminder tab's lead offset", () => {
  it("counts back from 09:00 on the due day, on the wall clock", () => {
    expect(reminderAt("2026-12-10", 0, "minutes")).toEqual({ day: "2026-12-10", time: "09:00" });
    expect(reminderAt("2026-12-10", 15, "minutes")).toEqual({ day: "2026-12-10", time: "08:45" });
    expect(reminderAt("2026-12-10", 24, "hours")).toEqual({ day: "2026-12-09", time: "09:00" });
    expect(reminderAt("2026-12-10", 2.5, "hours")).toEqual({ day: "2026-12-10", time: "06:30" });
    expect(reminderAt("2026-12-10", 1, "weeks")).toEqual({ day: "2026-12-03", time: "09:00" });
  });
});

describe("the Reminder tab's snooze chips", () => {
  it("reads minutes, hours and a day, and refuses what an alert cannot hold", () => {
    expect(snoozeMinutesOf("15")).toBe(15);
    expect(snoozeMinutesOf("2.5h")).toBe(150);
    expect(snoozeMinutesOf("1d")).toBe(1440);
    expect(snoozeMinutesOf("3d")).toBeNull();
    expect(snoozeMinutesOf("Mon")).toBeNull();
    expect(snoozeMinutesOf("0m")).toBeNull();
    expect(snoozeMinutesOf("0.5m")).toBeNull();
  });

  it("round-trips the stored list", () => {
    expect(snoozeLabels("5,60,90,1440")).toEqual(["5m", "1h", "1.5h", "1d"]);
    expect(snoozeStored(["5m", "1h", "1.5h", "1d"])).toBe("5,60,90,1440");
    expect(snoozeLabel(45)).toBe("45m");
  });
});
