import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  calendarDay,
  calendarEntries,
  calendarMonth,
  entryHasAlert,
  hiddenAlertCount,
  monthGrid,
  monthName,
} from "../calendar";
import { notesFirstLine } from "../schemas/todo-recurrence";
import type { RecurrenceRule } from "../recurrence";
import type { CalendarTodo, TodoOccurrenceRow } from "../schemas/todo-recurrence";

const WEEK = { from: "2026-11-01", to: "2026-11-07" };
const TODAY = "2026-11-04";

const daily: RecurrenceRule = {
  unit: "Day",
  every: 1,
  startTime: null,
  weekdays: null,
  monthMode: null,
  ordinal: null,
  weekday: null,
  endsOn: null,
  endsAfter: null,
};

function todo(over: Partial<CalendarTodo> = {}): CalendarTodo {
  return {
    todoItemId: 5,
    projectId: 2,
    projectName: "Bridge",
    title: "Inspect",
    startDate: "2026-10-30",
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
    ...over,
  };
}

function row(over: Partial<TodoOccurrenceRow> & { occursAt: string }): TodoOccurrenceRow {
  return {
    todoOccurrenceId: 1,
    todoItemId: 5,
    status: null,
    movedTo: null,
    isSkipped: false,
    rowVer: 30,
    ...over,
  };
}

const days = (r: ReturnType<typeof calendarEntries>) => r.entries.map((e) => e.day);

describe("calendarEntries over days not worked", () => {
  it("moves a to-do to the next day worked and says where it came from", () => {
    const r = calendarEntries(
      [todo({ startDate: "2026-11-03" })],
      [],
      WEEK,
      TODAY,
      new Set(["2026-11-03", "2026-11-04"]),
    );
    expect(r.entries.map((e) => [e.day, e.pushedFrom])).toEqual([["2026-11-05", "2026-11-03"]]);
  });

  it("leaves a to-do on a day that is worked", () => {
    const r = calendarEntries(
      [todo({ startDate: "2026-11-03" })],
      [],
      WEEK,
      TODAY,
      new Set(["2026-11-05"]),
    );
    expect(r.entries.map((e) => [e.day, e.pushedFrom])).toEqual([["2026-11-03", null]]);
  });

  it("moves each occurrence of a series and keeps the day order", () => {
    const r = calendarEntries(
      [todo({ rule: daily, startDate: "2026-11-02" })],
      [],
      WEEK,
      TODAY,
      new Set(["2026-11-03"]),
    );
    expect(days(r)).toEqual([
      "2026-11-02",
      "2026-11-04",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
    ]);
  });
});

describe("calendarEntries", () => {
  it("puts a one-off to-do booked on the planner on its booked day and time", () => {
    const slot = { start: "2026-11-06T09:15", end: "2026-11-06T10:00" };
    const r = calendarEntries([todo({ startDate: null, slot })], [], WEEK, TODAY);
    expect(r.entries.map((e) => [e.day, e.time])).toEqual([["2026-11-06", "09:15"]]);
    const later = calendarEntries([todo({ startDate: "2026-11-02", slot })], [], WEEK, TODAY);
    expect(later.entries.map((e) => e.day)).toEqual(["2026-11-06"]);
  });

  it("shows a one-off on its start date, and only inside the window", () => {
    const shown = todo({ startDate: "2026-11-03" });
    const r = calendarEntries(
      [
        shown,
        todo({ todoItemId: 6, startDate: "2026-11-08" }),
        todo({ todoItemId: 7, startDate: null }),
      ],
      [],
      WEEK,
      TODAY,
    );
    expect(r).toEqual({
      entries: [
        {
          key: "5",
          todo: shown,
          day: "2026-11-03",
          pushedFrom: null,
          time: null,
          status: "Not Started",
          occurrence: null,
        },
      ],
      cut: 0,
    });
  });

  it("shows each day of a daily series, its due date moved with it", () => {
    const r = calendarEntries([todo({ rule: daily, dueDate: "2026-11-01" })], [], WEEK, TODAY);
    expect(days(r)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
    ]);
    expect(r.entries[0]).toMatchObject({
      key: "5@2026-11-01T00:00:00",
      time: null,
      status: null,
      occurrence: {
        occursAt: "2026-11-01T00:00:00",
        movedTo: null,
        isSkipped: false,
        dueDate: "2026-11-03",
        rowVer: null,
      },
    });
  });

  it("applies an occurrence's own status", () => {
    const r = calendarEntries(
      [todo({ rule: daily })],
      [row({ occursAt: "2026-11-02T00:00:00", status: "Completed" })],
      WEEK,
      TODAY,
    );
    expect(r.entries[1]).toMatchObject({
      day: "2026-11-02",
      status: "Completed",
      occurrence: { rowVer: 30 },
    });
  });

  it("shows a moved occurrence on its new day, and drops one moved out of the window", () => {
    const r = calendarEntries(
      [todo({ rule: daily, dueDate: "2026-11-01" })],
      [
        row({ occursAt: "2026-11-02T00:00:00", movedTo: "2026-11-06T00:00:00" }),
        row({ occursAt: "2026-11-03T00:00:00", movedTo: "2026-12-15T00:00:00" }),
      ],
      WEEK,
      TODAY,
    );
    expect(days(r)).toEqual([
      "2026-11-01",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-06",
      "2026-11-07",
    ]);
    const moved = r.entries.find((e) => e.key === "5@2026-11-02T00:00:00");
    expect(moved).toMatchObject({
      day: "2026-11-06",
      occurrence: { movedTo: "2026-11-06T00:00:00", dueDate: "2026-11-08" },
    });
  });

  it("brings in an occurrence moved from outside the window, if its rule still makes it", () => {
    const everyOther = { ...daily, every: 2 };
    const r = calendarEntries(
      [todo({ rule: everyOther, startDate: "2026-10-20" })],
      [
        row({ occursAt: "2026-10-28T00:00:00", movedTo: "2026-11-03T00:00:00" }),
        row({ occursAt: "2026-10-29T00:00:00", movedTo: "2026-11-05T00:00:00" }),
      ],
      WEEK,
      TODAY,
    );
    expect(r.entries.map((e) => e.key)).toEqual([
      "5@2026-11-01T00:00:00",
      "5@2026-10-28T00:00:00",
      "5@2026-11-03T00:00:00",
      "5@2026-11-05T00:00:00",
      "5@2026-11-07T00:00:00",
    ]);
  });

  it("keeps a skipped occurrence, flagged, so it can be shown and undone", () => {
    const r = calendarEntries(
      [todo({ rule: daily })],
      [row({ occursAt: "2026-11-05T00:00:00", isSkipped: true })],
      WEEK,
      TODAY,
    );
    expect(r.entries).toHaveLength(7);
    expect(r.entries[4]).toMatchObject({ day: "2026-11-05", occurrence: { isSkipped: true } });
  });

  it("ends a closed series' occurrences after today and keeps the past ones", () => {
    const r = calendarEntries([todo({ rule: daily, status: "Completed" })], [], WEEK, TODAY);
    expect(days(r)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]);
  });

  it("cuts an hourly series at the cap, says so, and times each entry", () => {
    const hourly: RecurrenceRule = { ...daily, unit: "Hour", startTime: "09:30" };
    const grid = monthGrid("2026-11").window;
    const r = calendarEntries([todo({ rule: hourly, startDate: "2026-10-01" })], [], grid, TODAY);
    expect(r.cut).toBe(1);
    expect(r.entries).toHaveLength(1000);
    expect(r.entries.slice(0, 2).map((e) => [e.day, e.time])).toEqual([
      ["2026-10-26", "00:30"],
      ["2026-10-26", "01:30"],
    ]);
  });

  it("orders by day, then time, then title", () => {
    const r = calendarEntries(
      [
        todo({ todoItemId: 1, title: "Zinc", startDate: "2026-11-02" }),
        todo({ todoItemId: 2, title: "Alum", startDate: "2026-11-02" }),
        todo({ todoItemId: 3, title: "Alpha", startDate: "2026-11-01" }),
      ],
      [],
      WEEK,
      TODAY,
    );
    expect(r.entries.map((e) => e.todo.title)).toEqual(["Alpha", "Alum", "Zinc"]);
  });
});

describe("entryHasAlert", () => {
  it("is true for a one-off whose to-do has an alert, and false without one", () => {
    const [withAlert] = calendarEntries(
      [todo({ startDate: "2026-11-03", alertDay: "2026-11-03" })],
      [],
      WEEK,
      TODAY,
    ).entries;
    const [without] = calendarEntries([todo({ startDate: "2026-11-03" })], [], WEEK, TODAY).entries;
    expect(entryHasAlert(withAlert)).toBe(true);
    expect(entryHasAlert(without)).toBe(false);
  });

  it("marks only the occurrence on the alert's day for a series", () => {
    const r = calendarEntries(
      [todo({ rule: daily, startDate: "2026-11-02", alertDay: "2026-11-04" })],
      [],
      WEEK,
      TODAY,
    );
    expect(r.entries.filter(entryHasAlert).map((e) => e.day)).toEqual(["2026-11-04"]);
  });

  it("follows an occurrence that was pushed to the next day worked", () => {
    const r = calendarEntries(
      [todo({ rule: daily, startDate: "2026-11-02", alertDay: "2026-11-04" })],
      [],
      WEEK,
      TODAY,
      new Set(["2026-11-03"]),
    );
    const marked = r.entries.filter(entryHasAlert);
    expect(marked.map((e) => [e.day, e.pushedFrom])).toEqual([
      ["2026-11-04", "2026-11-03"],
      ["2026-11-04", null],
    ]);
  });

  it("marks no occurrence of a series whose alert is on a day it does not occur", () => {
    const everyOther = { ...daily, every: 2 };
    const r = calendarEntries(
      [todo({ rule: everyOther, startDate: "2026-11-01", alertDay: "2026-11-02" })],
      [],
      WEEK,
      TODAY,
    );
    expect(r.entries.some(entryHasAlert)).toBe(false);
  });
});

describe("hiddenAlertCount", () => {
  const crowded = (alertAt: number | null) =>
    calendarEntries(
      Array.from({ length: 5 }, (_, i) =>
        todo({
          todoItemId: i + 1,
          title: `Task ${i}`,
          startDate: "2026-11-03",
          alertDay: i === alertAt ? "2026-11-03" : null,
        }),
      ),
      [],
      WEEK,
      TODAY,
    ).entries;

  it("is zero when no entry has an alert", () => {
    expect(hiddenAlertCount(crowded(null), 3)).toBe(0);
  });

  it("counts an alert on an entry behind the limit", () => {
    expect(hiddenAlertCount(crowded(4), 3)).toBe(1);
  });

  it("ignores an alert on an entry that is shown", () => {
    expect(hiddenAlertCount(crowded(1), 3)).toBe(0);
  });

  it("is zero when the limit shows every entry", () => {
    expect(hiddenAlertCount(crowded(4), Infinity)).toBe(0);
  });
});

describe("calendarMonth", () => {
  it("takes a well-formed month", () => {
    expect(calendarMonth("2027-02", TODAY)).toBe("2027-02");
  });

  it.each(["2036-07", "1912-04", "0099-03"])("goes straight to %j", (value) => {
    expect(calendarMonth(value, TODAY)).toBe(value);
  });

  it("stops at the last month a whole grid fits in", () => {
    expect(calendarMonth("9999-12", TODAY)).toBe("9999-11");
  });

  it.each([undefined, "", "2026-13", "2026-00", "26-11", "2026-1", "2026-11-01", "0000-01"])(
    "falls back to today's month for %j",
    (value) => {
      expect(calendarMonth(value, TODAY)).toBe("2026-11");
    },
  );
});

describe("calendarDay", () => {
  it.each(["2026-11-10", "2028-02-29", "2026-12-31", "2036-07-15"])(
    "takes the real day %j",
    (value) => {
      expect(calendarDay(value)).toBe(value);
    },
  );

  it.each([
    undefined,
    "",
    "2026-11",
    "2026-02-30",
    "2027-02-29",
    "2026-13-01",
    "2026-11-1",
    "0000-01-01",
    "2026-11-10T00:00",
    "x2026-11-10",
  ])("ignores %j", (value) => {
    expect(calendarDay(value)).toBeNull();
  });
});

describe("monthGrid", () => {
  it("covers six Monday-first weeks around the month", () => {
    const grid = monthGrid("2026-11");
    expect(grid.days).toHaveLength(42);
    expect(grid.days[0]).toBe("2026-10-26");
    expect(grid.days[6]).toBe("2026-11-01");
    expect(grid.days[41]).toBe("2026-12-06");
    expect(grid.window).toEqual({ from: "2026-10-26", to: "2026-12-06" });
    expect([grid.previous, grid.next]).toEqual(["2026-10", "2026-12"]);
  });

  it("starts on the 1st when the month starts on a Monday", () => {
    expect(monthGrid("2026-06").days[0]).toBe("2026-06-01");
  });

  it("keeps an early year as written", () => {
    const grid = monthGrid("0099-03");
    expect(grid.days[6]).toBe("0099-03-01");
    expect([grid.previous, grid.next]).toEqual(["0099-02", "0099-04"]);
  });

  it("crosses the year both ways", () => {
    expect(monthGrid("2027-01").previous).toBe("2026-12");
    expect(monthGrid("2026-12").next).toBe("2027-01");
  });
});

describe("notesFirstLine", () => {
  it("gives the first non-empty line as plain text", () => {
    expect(notesFirstLine("<p></p><p>Bring <b>the</b> plans &amp; keys</p><p>Second</p>")).toBe(
      "Bring the plans & keys",
    );
    expect(notesFirstLine("one<br>two")).toBe("one");
  });

  it("is null for no notes or empty markup", () => {
    expect(notesFirstLine(null)).toBeNull();
    expect(notesFirstLine("<p> </p>")).toBeNull();
  });

  it("cuts a long line", () => {
    const line = notesFirstLine(`<p>${"a".repeat(300)}</p>`);
    expect(line).toHaveLength(140);
    expect(line?.endsWith("…")).toBe(true);
  });
});

describe("monthName", () => {
  it("names the month and year in English", () => {
    expect(monthName("2026-12")).toBe("December 2026");
    expect(monthName("2027-01")).toBe("January 2027");
  });

  it("follows Previous and Next across a year", () => {
    const december = monthGrid("2026-12");
    expect(monthName(december.next)).toBe("January 2027");
    expect(monthName(december.previous)).toBe("November 2026");
  });

  it("does not depend on the PC's language", () => {
    const source = readFileSync("src/modules/todo-items/calendar.ts", "utf8");
    const body = source.slice(source.indexOf("export function monthName"));
    expect(body.slice(0, body.indexOf("\n}"))).not.toMatch(/Intl|toLocale/);
  });
});
