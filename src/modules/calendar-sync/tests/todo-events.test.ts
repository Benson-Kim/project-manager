import { describe, expect, it } from "vitest";
import { CALENDAR_MAX_DAYS } from "@/modules/todo-items/recurrence";
import type { RecurrenceRule } from "@/modules/todo-items/recurrence";
import type { CalendarTodo, TodoOccurrenceRow } from "@/modules/todo-items/schemas/todo-recurrence";
import { feedWindow, todoEvents, todoLink, windowChunks } from "../todo-events";

const WEEK = { from: "2026-12-07", to: "2026-12-13" };
const TODAY = "2026-12-09";
const ORIGIN = "https://pm.example.com";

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
    startDate: "2026-12-01",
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

function occurrence(over: Partial<TodoOccurrenceRow> & { occursAt: string }): TodoOccurrenceRow {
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

const events = (
  todos: CalendarTodo[],
  occurrences: TodoOccurrenceRow[] = [],
  over: { origin?: string | null; notWorked?: Set<string> } = {},
) =>
  todoEvents({
    todos,
    occurrences,
    window: WEEK,
    today: TODAY,
    notWorked: over.notWorked ?? new Set(),
    origin: over.origin === undefined ? ORIGIN : over.origin,
  });

describe("todoEvents for one-offs", () => {
  it("puts a to-do on the planner at its slot", () => {
    const [event] = events([
      todo({ slot: { start: "2026-12-10T09:00", end: "2026-12-10T10:30" }, dueDate: "2026-12-12" }),
    ]);
    expect(event).toEqual({
      uid: "todo-5@modulus",
      title: "Inspect",
      when: { kind: "time", start: "2026-12-10T09:00", end: "2026-12-10T10:30" },
      description: "Project: Bridge\nhttps://pm.example.com/todo?id=5",
      url: "https://pm.example.com/todo?id=5",
    });
  });

  it("puts an unscheduled to-do on its due date for the whole day, else its start date", () => {
    expect(
      events([
        todo({ todoItemId: 1, startDate: "2026-12-01", dueDate: "2026-12-11" }),
        todo({ todoItemId: 2, startDate: "2026-12-08", dueDate: null }),
      ]).map((e) => [e.uid, e.when]),
    ).toEqual([
      ["todo-2@modulus", { kind: "day", day: "2026-12-08" }],
      ["todo-1@modulus", { kind: "day", day: "2026-12-11" }],
    ]);
  });

  it("leaves out completed and cancelled to-dos, and those outside the window", () => {
    expect(
      events([
        todo({ todoItemId: 1, dueDate: "2026-12-10", status: "Completed" }),
        todo({ todoItemId: 2, dueDate: "2026-12-10", status: "Cancelled" }),
        todo({ todoItemId: 3, dueDate: "2026-12-20" }),
        todo({ todoItemId: 4, startDate: null, dueDate: null }),
      ]),
    ).toEqual([]);
  });

  it("names an untitled to-do, and writes no project line without a project", () => {
    const [event] = events([
      todo({ title: "  ", projectId: null, projectName: null, dueDate: "2026-12-10" }),
    ]);
    expect(event?.title).toBe("Untitled to-do");
    expect(event?.description).toBe("https://pm.example.com/todo?id=5");
  });

  it("links nowhere on the desktop", () => {
    const [event] = events([todo({ dueDate: "2026-12-10" })], [], { origin: null });
    expect(event?.url).toBeNull();
    expect(event?.description).toBe("Project: Bridge");
  });
});

describe("todoEvents for repeats", () => {
  const series = todo({ rule: daily, startDate: "2026-12-11" });

  it("is one all-day event per occurrence, each with its own id", () => {
    expect(events([series]).map((e) => [e.uid, e.when])).toEqual([
      ["todo-5-20261211000000@modulus", { kind: "day", day: "2026-12-11" }],
      ["todo-5-20261212000000@modulus", { kind: "day", day: "2026-12-12" }],
      ["todo-5-20261213000000@modulus", { kind: "day", day: "2026-12-13" }],
    ]);
  });

  it("leaves out skipped and done occurrences, and keeps moved ones where they moved to", () => {
    const r = events(
      [series],
      [
        occurrence({ occursAt: "2026-12-11T00:00:00", isSkipped: true }),
        occurrence({ occursAt: "2026-12-12T00:00:00", status: "Completed" }),
        occurrence({ occursAt: "2026-12-13T00:00:00", movedTo: "2026-12-10T00:00:00" }),
      ],
    );
    expect(r.map((e) => [e.uid, e.when])).toEqual([
      ["todo-5-20261213000000@modulus", { kind: "day", day: "2026-12-10" }],
    ]);
  });

  it("times an hourly occurrence, an hour long without a slot to take the length from", () => {
    const hourly = todo({
      rule: { ...daily, unit: "Hour", every: 8, startTime: "06:00" },
      startDate: "2026-12-13",
    });
    expect(events([hourly]).map((e) => e.when)).toEqual([
      { kind: "time", start: "2026-12-13T06:00", end: "2026-12-13T07:00" },
      { kind: "time", start: "2026-12-13T14:00", end: "2026-12-13T15:00" },
      { kind: "time", start: "2026-12-13T22:00", end: "2026-12-13T23:00" },
    ]);
  });

  it("takes an hourly occurrence's length from the series' slot", () => {
    const hourly = todo({
      rule: { ...daily, unit: "Hour", every: 12, startTime: "08:00" },
      startDate: "2026-12-13",
      slot: { start: "2026-12-13T08:00", end: "2026-12-13T08:30" },
    });
    expect(events([hourly]).map((e) => e.when)).toEqual([
      { kind: "time", start: "2026-12-13T08:00", end: "2026-12-13T08:30" },
      { kind: "time", start: "2026-12-13T20:00", end: "2026-12-13T20:30" },
    ]);
  });

  it("moves an occurrence off a day not worked, as the app's calendar does", () => {
    const r = events([series], [], { notWorked: new Set(["2026-12-11"]) });
    expect(r.map((e) => e.when)).toContainEqual({ kind: "day", day: "2026-12-12" });
    expect(r.map((e) => e.when)).not.toContainEqual({ kind: "day", day: "2026-12-11" });
  });

  it("ends a closed series", () => {
    expect(events([todo({ rule: daily, startDate: "2026-12-11", status: "Completed" })])).toEqual(
      [],
    );
  });
});

describe("windows", () => {
  it("reaches two weeks back and 90 days ahead", () => {
    expect(feedWindow("2026-12-11")).toEqual({ from: "2026-11-27", to: "2027-03-11" });
  });

  it("cuts a long window into back-to-back pieces the calendar proc accepts", () => {
    const window = feedWindow("2026-12-11");
    const chunks = windowChunks(window);
    expect(chunks[0]?.from).toBe(window.from);
    expect(chunks.at(-1)?.to).toBe(window.to);
    for (const [i, chunk] of chunks.entries()) {
      const days = (Date.parse(chunk.to) - Date.parse(chunk.from)) / 86_400_000 + 1;
      expect(days).toBeLessThanOrEqual(CALENDAR_MAX_DAYS);
      const next = chunks[i + 1];
      if (next) expect(Date.parse(next.from) - Date.parse(chunk.to)).toBe(86_400_000);
    }
  });

  it("keeps a short window whole", () => {
    expect(windowChunks({ from: "2026-12-01", to: "2026-12-01" })).toEqual([
      { from: "2026-12-01", to: "2026-12-01" },
    ]);
  });

  it("links to the to-do", () => {
    expect(todoLink(ORIGIN, 9)).toBe("https://pm.example.com/todo?id=9");
    expect(todoLink(null, 9)).toBeNull();
  });
});
