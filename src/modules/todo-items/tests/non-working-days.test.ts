import { describe, expect, it } from "vitest";
import {
  daysThatMoveWork,
  markerFor,
  nextDayWorked,
  nonWorkingDaysByDay,
  timeOffConflict,
  viewerDaysOff,
  whoIsOut,
} from "../non-working-days";
import { calendarEntries } from "../calendar";
import type { NonWorkingDay, NonWorkingDayKind } from "../schemas/non-working-day";
import type { CalendarTodo } from "../schemas/todo-recurrence";

const day = (
  nonWorkingDayId: number,
  date: string,
  kind: NonWorkingDayKind,
  userId?: number | null,
): NonWorkingDay => {
  const owner = userId ?? (kind === "holiday" ? null : 7);
  return {
    nonWorkingDayId,
    userId: owner,
    scope: owner === null ? "holiday" : "own",
    personId: null,
    personName: null,
    canEdit: true,
    day: date,
    kind,
    icon: "sun",
    note: null,
    rowVer: 1,
  };
};

describe("nonWorkingDaysByDay", () => {
  it("keys the days it is given", () => {
    const byDay = nonWorkingDaysByDay([
      day(1, "2026-12-24", "holiday"),
      day(2, "2026-12-28", "off"),
    ]);
    expect([...byDay.keys()]).toEqual(["2026-12-24", "2026-12-28"]);
    expect(byDay.get("2026-12-24")).toHaveLength(1);
  });

  it("keeps both the statutory holiday and the viewer's own day on one date, holiday first", () => {
    const byDay = nonWorkingDaysByDay([
      day(2, "2026-12-25", "vacation"),
      day(1, "2026-12-25", "holiday"),
    ]);
    expect(byDay.get("2026-12-25")?.map((d) => d.kind)).toEqual(["holiday", "vacation"]);
  });

  it("orders two days of the same kind by their id, so a repaint cannot reshuffle them", () => {
    const byDay = nonWorkingDaysByDay([day(9, "2026-12-25", "off"), day(3, "2026-12-25", "off")]);
    expect(byDay.get("2026-12-25")?.map((d) => d.nonWorkingDayId)).toEqual([3, 9]);
  });

  it("keeps every entry one person has on one day", () => {
    const byDay = nonWorkingDaysByDay([
      day(4, "2026-12-09", "training"),
      day(2, "2026-12-09", "vacation"),
      day(3, "2026-12-09", "vacation"),
    ]);
    expect(byDay.get("2026-12-09")?.map((d) => d.nonWorkingDayId)).toEqual([2, 3, 4]);
    expect(daysThatMoveWork(byDay.get("2026-12-09") ?? []).size).toBe(0);
  });

  it("drops days outside the window it is given", () => {
    const byDay = nonWorkingDaysByDay(
      [day(1, "2026-11-30", "off"), day(2, "2026-12-01", "off"), day(3, "2027-01-11", "off")],
      { from: "2026-12-01", to: "2027-01-10" },
    );
    expect([...byDay.keys()]).toEqual(["2026-12-01"]);
  });

  it("keeps the window's own edges", () => {
    const byDay = nonWorkingDaysByDay([day(1, "2026-12-01", "off"), day(2, "2027-01-10", "off")], {
      from: "2026-12-01",
      to: "2027-01-10",
    });
    expect([...byDay.keys()]).toEqual(["2026-12-01", "2027-01-10"]);
  });

  it("returns an empty map for no days", () => {
    expect(nonWorkingDaysByDay([]).size).toBe(0);
  });
});

describe("markerFor", () => {
  it("gives the day's leading marker, and nothing for a working day", () => {
    const byDay = nonWorkingDaysByDay([
      day(2, "2026-12-25", "vacation"),
      day(1, "2026-12-25", "holiday"),
    ]);
    expect(markerFor(byDay, "2026-12-25")?.kind).toBe("holiday");
    expect(markerFor(byDay, "2026-12-26")).toBeUndefined();
  });
});

describe("daysThatMoveWork", () => {
  it("moves nothing off a vacation day, a day off or a statutory holiday", () => {
    const set = daysThatMoveWork([
      day(1, "2026-12-25", "holiday"),
      day(2, "2026-12-25", "vacation"),
      day(3, "2026-12-28", "off"),
    ]);
    expect([...set]).toEqual([]);
  });
});

describe("nextDayWorked", () => {
  const notWorked = new Set(["2026-12-24", "2026-12-25", "2026-12-26"]);

  it("leaves a day that is worked where it is", () => {
    expect(nextDayWorked("2026-12-23", notWorked)).toBe("2026-12-23");
  });

  it("steps over a run of days not worked, month end included", () => {
    expect(nextDayWorked("2026-12-24", notWorked)).toBe("2026-12-27");
    expect(nextDayWorked("2026-12-31", new Set(["2026-12-31"]))).toBe("2027-01-01");
  });

  it("gives the day back rather than walking for ever", () => {
    const everyDay = new Set(
      Array.from({ length: 800 }, (_, i) =>
        new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
      ),
    );
    expect(nextDayWorked("2026-01-01", everyDay)).toBe("2026-01-01");
  });
});

describe("a calendar built from the marks the app holds", () => {
  const todo: CalendarTodo = {
    todoItemId: 5,
    projectId: 2,
    projectName: "Bridge",
    title: "Inspect",
    startDate: "2026-12-25",
    dueDate: null,
    priority: null,
    status: "Not Started",
    assignee: null,
    assigneePersonId: null,
    noteLine: null,
    slot: null,
    rowVer: 9,
    actorAccess: "Manager",
    alertDay: null,
    rule: null,
  };

  it("leaves a to-do on the vacation day it was given", () => {
    const marks = [day(1, "2026-12-25", "vacation"), day(2, "2026-12-26", "holiday")];
    const { entries } = calendarEntries(
      [todo],
      [],
      { from: "2026-12-21", to: "2026-12-27" },
      "2026-12-21",
      daysThatMoveWork(marks),
    );
    expect(entries.map((entry) => [entry.day, entry.pushedFrom])).toEqual([["2026-12-25", null]]);
  });
});

describe("time off (ADR-0089)", () => {
  const off = (id: number, date: string, personId: number, kind: NonWorkingDayKind = "sick") =>
    ({
      ...day(id, date, kind, null),
      userId: null,
      scope: "person",
      personId,
      personName: personId === 1 ? "Ann" : "Bo",
    }) as NonWorkingDay;

  it("keeps someone else's time off out of the viewer's own day marks", () => {
    expect(nonWorkingDaysByDay([off(1, "2026-12-14", 1)]).size).toBe(0);
    expect(viewerDaysOff([off(1, "2026-12-14", 1), day(2, "2026-12-25", "holiday")])).toHaveLength(
      1,
    );
  });

  it("never moves the viewer's work for someone else's vacation", () => {
    expect(daysThatMoveWork([off(1, "2026-12-14", 1, "vacation")]).size).toBe(0);
  });

  it("lists who is out each day by name, once per person", () => {
    const out = whoIsOut([
      off(1, "2026-12-14", 2),
      off(2, "2026-12-14", 1),
      off(3, "2026-12-15", 1),
    ]);
    expect(out.get("2026-12-14")?.map((d) => d.personName)).toEqual(["Ann", "Bo"]);
    expect(out.get("2026-12-15")).toHaveLength(1);
  });

  it("finds the time off a to-do lands on, for its own person only", () => {
    const days = [off(1, "2026-12-14", 1)];
    expect(timeOffConflict({ personId: 1, day: "2026-12-14" }, days)?.kind).toBe("sick");
    expect(timeOffConflict({ personId: 2, day: "2026-12-14" }, days)).toBeNull();
    expect(timeOffConflict({ personId: null, day: "2026-12-14" }, days)).toBeNull();
    expect(timeOffConflict({ personId: 1, day: "2026-12-15" }, days)).toBeNull();
  });
});
