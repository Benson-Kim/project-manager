import { describe, expect, it } from "vitest";
import { boardColumns, NO_STATUS } from "@/modules/todo-items/board";
import { todoCsvRows } from "@/modules/todo-items/export";
import type { TodoItemListRow } from "@/modules/todo-items/schemas/todo-item";
import { alertAt, triageOf } from "@/modules/todo-items/triage";

describe("boardColumns", () => {
  it("keeps the list's order, then retired statuses, then No status last", () => {
    expect(
      boardColumns(["Not Started", "Completed"], ["Old", NO_STATUS, "Completed", "Old"]),
    ).toEqual(["Not Started", "Completed", "Old", NO_STATUS]);
  });
  it("shows every listed status even with no to-do in it", () => {
    expect(boardColumns(["A", "B"], [])).toEqual(["A", "B"]);
  });
});

describe("triageOf", () => {
  const base = { AlertType: "Normal", TodoAlertId: 1, AlertTime: "09:00", SnoozeCount: 0 };
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  it("reads the alert's wall clock", () => {
    expect(alertAt({ AlertDay: day("2026-12-10"), AlertTime: "09:30:00" })).toBe(
      "2026-12-10T09:30",
    );
  });
  it("is missed once the alert time has passed", () => {
    expect(triageOf({ ...base, AlertDay: day("2026-12-10") }, "2026-12-10T09:00:00")).toBe(
      "missed",
    );
  });
  it("is upcoming before, or snoozed when it was snoozed", () => {
    expect(triageOf({ ...base, AlertDay: day("2026-12-11") }, "2026-12-10T10:00")).toBe("upcoming");
    expect(
      triageOf({ ...base, SnoozeCount: 1, AlertDay: day("2026-12-11") }, "2026-12-10T10:00"),
    ).toBe("snoozed");
  });
  it("puts an overdue to-do with no alert under missed, a due-soon one under upcoming", () => {
    const none = { ...base, TodoAlertId: null, AlertDay: null };
    expect(triageOf({ ...none, AlertType: "Overdue" }, "2026-12-10T10:00")).toBe("missed");
    expect(triageOf({ ...none, AlertType: "Approaching Deadline" }, "2026-12-10T10:00")).toBe(
      "upcoming",
    );
  });
});

describe("todoCsvRows", () => {
  it("writes a heading row and one row per to-do, effort as a number", () => {
    const row = {
      TodoItem: "Ship",
      ProjectName: "Alpha",
      Status: "In Progress",
      Priority: "High",
      Assignee: "Ann",
      StartDate: null,
      DueDate: new Date("2026-12-12T00:00:00Z"),
      TodoType: "Milestone",
      EffortHours: 2.5,
      Repeats: false,
      Next: null,
      Notes: null,
    } as unknown as TodoItemListRow;
    const [head, cells] = todoCsvRows([row]);
    expect(head).toHaveLength(cells.length);
    expect(cells).toContain("2026-12-12");
    expect(cells).toContainEqual({ number: "2.5" });
  });
});
