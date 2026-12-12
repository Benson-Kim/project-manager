import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import type { RecurrenceRule } from "../recurrence";
import {
  applyPreset,
  draftOf,
  errorsOf,
  patternKey,
  presetOf,
  ruleOf,
  summaryOf,
  WORKWEEK,
} from "../recurrence-draft";
import { recurrenceRuleSchema } from "../schemas/todo-recurrence";

const R = messages.todoItems.repeat;
const WEDNESDAY = "2026-11-04";
const fresh = draftOf(null, WEDNESDAY);

describe("the Repeat section's draft", () => {
  it("maps every preset to a valid saved rule", () => {
    const cases = [
      ["Daily", "Day", "1"],
      ["Weekdays", "Week", "1"],
      ["Weekly", "Week", "1"],
      ["Bi-weekly", "Week", "2"],
      ["Monthly", "Month", "1"],
      ["Quarterly", "Month", "3"],
      ["Yearly", "Month", "12"],
    ] as const;
    for (const [preset, unit, every] of cases) {
      const draft = applyPreset(fresh, preset);
      expect(draft.unit).toBe(unit);
      expect(draft.every).toBe(every);
      expect(recurrenceRuleSchema.safeParse(ruleOf(draft)).success).toBe(true);
    }
  });

  it("Daily clears stale week and month fields", () => {
    const draft = applyPreset(
      {
        ...fresh,
        unit: "Month",
        every: "6",
        weekdays: 127,
        monthMode: "NthWeekday",
        ordinal: -1,
        weekday: 5,
      },
      "Daily",
    );
    expect(ruleOf(draft)).toMatchObject({
      unit: "Day",
      every: 1,
      startTime: null,
      weekdays: null,
      monthMode: null,
      ordinal: null,
      weekday: null,
    });
  });
  it("starts a new rule as weekly, every 1, on the start date's weekday, with no end", () => {
    expect(ruleOf(fresh)).toEqual({
      unit: "Week",
      every: 1,
      startTime: null,
      weekdays: 4,
      monthMode: null,
      ordinal: null,
      weekday: null,
      endsOn: null,
      endsAfter: null,
      monthDay: null,
      scheduleBasis: "scheduled",
      weekendHandling: "allow",
      yearMonth: null,
      yearDay: null,
    });
    expect(recurrenceRuleSchema.safeParse(ruleOf(fresh)).success).toBe(true);
  });

  it("sends a time only for hourly, days only for weekly, and the weekday only for an nth weekday", () => {
    expect(ruleOf({ ...fresh, unit: "Hour" })).toMatchObject({
      startTime: "09:00",
      weekdays: null,
    });
    expect(ruleOf({ ...fresh, unit: "Day" })).toMatchObject({ startTime: null, weekdays: null });
    expect(ruleOf({ ...fresh, unit: "Month" })).toMatchObject({
      monthMode: "DayOfMonth",
      ordinal: null,
      weekday: null,
      weekdays: null,
    });
    expect(ruleOf({ ...fresh, unit: "Month", monthMode: "NthWeekday" })).toMatchObject({
      ordinal: 1,
      weekday: 3,
    });
  });

  it("sends only the chosen ending", () => {
    expect(ruleOf({ ...fresh, ending: "after", endsOn: "2027-01-01" })).toMatchObject({
      endsOn: null,
      endsAfter: 10,
    });
    expect(ruleOf({ ...fresh, ending: "on", endsOn: "2027-01-01" })).toMatchObject({
      endsOn: "2027-01-01",
      endsAfter: null,
    });
  });

  it("reads a saved rule back unchanged", () => {
    const saved: RecurrenceRule = {
      unit: "Month",
      every: 2,
      startTime: null,
      weekdays: null,
      monthMode: "NthWeekday",
      ordinal: -1,
      weekday: 5,
      endsOn: "2027-06-30",
      endsAfter: null,
      monthDay: null,
      scheduleBasis: "scheduled",
      weekendHandling: "allow",
      yearMonth: null,
      yearDay: null,
    };
    expect(ruleOf(draftOf(saved, WEDNESDAY))).toEqual(saved);
  });

  it("warns on a pattern change and not on an ending change", () => {
    const saved = ruleOf(fresh);
    expect(patternKey(ruleOf({ ...fresh, ending: "after" }))).toBe(patternKey(saved));
    expect(patternKey(ruleOf({ ...fresh, every: "2" }))).not.toBe(patternKey(saved));
    expect(patternKey(ruleOf({ ...fresh, weekdays: 5 }))).not.toBe(patternKey(saved));
    const hourly = ruleOf({ ...fresh, unit: "Hour" });
    expect(patternKey({ ...hourly, startTime: "09:00:00" })).toBe(patternKey(hourly));
  });

  it("gives range issues the proc's words", () => {
    const tooMany = recurrenceRuleSchema.safeParse(ruleOf({ ...fresh, every: "1000" }));
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) expect(errorsOf(tooMany.error).every).toBe(R.everyRange);
    const noDate = recurrenceRuleSchema.safeParse(ruleOf({ ...fresh, ending: "on", endsOn: "" }));
    expect(noDate.success).toBe(false);
    if (!noDate.success) expect(errorsOf(noDate.error).endsOn).toBe(R.endsOnMissing);
  });
});

describe("the Repeat section's prototype controls", () => {
  it("keeps a saved day of the month when the rule is opened again", () => {
    const saved = ruleOf({ ...applyPreset(fresh, "Monthly"), monthDay: 20 });
    expect(saved.monthDay).toBe(20);
    expect(draftOf(saved, WEDNESDAY).monthDay).toBe(20);
  });

  it("sends a day of the month only for a monthly rule", () => {
    expect(ruleOf(applyPreset(fresh, "Weekly")).monthDay).toBeNull();
    expect(ruleOf(applyPreset(fresh, "Yearly")).monthDay).toBeNull();
    expect(ruleOf(applyPreset(fresh, "Monthly")).monthDay).toBe(4);
  });

  it("treats every 24 months as every 2 years on the chosen month and day", () => {
    const rule = ruleOf({
      ...applyPreset(fresh, "Yearly"),
      every: "24",
      yearMonth: 2,
      yearDay: 15,
    });
    expect(rule).toMatchObject({ unit: "Month", every: 24, yearMonth: 2, yearDay: 15 });
    expect(summaryOf(rule)).toBe("Every 2 years on Mar 15");
  });

  it("follows the draft with the preset chips", () => {
    expect(presetOf(applyPreset(fresh, "Weekdays"))).toBe("Weekdays");
    expect(presetOf(applyPreset(applyPreset(fresh, "Weekdays"), "Weekly"))).toBe("Weekly");
    expect(applyPreset(applyPreset(fresh, "Weekdays"), "Weekly").weekdays).toBe(1);
    expect(presetOf({ ...fresh, every: "3" })).toBe("Custom");
    expect(presetOf(applyPreset(fresh, "Quarterly"))).toBe("Quarterly");
  });

  it("drafts a rule saved after completion on the scheduled basis, the only one dates follow", () => {
    const saved: RecurrenceRule = { ...ruleOf(fresh), scheduleBasis: "completion" };
    expect(ruleOf(draftOf(saved, WEDNESDAY)).scheduleBasis).toBe("scheduled");
  });

  it("sums the rule up in one line, as the prototype does", () => {
    expect(summaryOf(ruleOf({ ...fresh, weekdays: 1 | 4 }))).toBe("Every week on Mon, Wed");
    expect(summaryOf(ruleOf({ ...fresh, weekdays: WORKWEEK }))).toBe("Every weekday (Mon–Fri)");
    expect(
      summaryOf(
        ruleOf({
          ...applyPreset(fresh, "Monthly"),
          monthMode: "LastDay",
          weekendHandling: "prevFri",
          ending: "after",
          endsAfter: "6",
        }),
      ),
    ).toBe("Monthly on the last day · shift weekend → Fri · 6×");
    expect(
      summaryOf(
        ruleOf({
          ...applyPreset(fresh, "Quarterly"),
          monthMode: "NthWeekday",
          ordinal: 2,
          weekday: 2,
        }),
      ),
    ).toBe("Every 3 months on the second Tue");
  });

  it("counts weekend handling and the chosen days as part of how it repeats", () => {
    const monthly = ruleOf(applyPreset(fresh, "Monthly"));
    expect(patternKey({ ...monthly, monthDay: 9 })).not.toBe(patternKey(monthly));
    expect(patternKey({ ...monthly, weekendHandling: "nextMon" })).not.toBe(patternKey(monthly));
    expect(patternKey({ ...monthly, endsAfter: 3 })).toBe(patternKey(monthly));
  });
});
