import { describe, expect, it } from "vitest";
import { groupMyWork, myWorkGroupOf } from "../my-work";
import type { Assignment } from "../schemas/assignment";

const TODAY = "2026-12-10";

const work = (
  assignmentId: number,
  dueDate: string | null,
  extra: Partial<Assignment> = {},
): Assignment => ({
  assignmentId,
  projectId: 1,
  projectName: "Clinic",
  entityName: "app.TodoItem",
  entityId: assignmentId * 10,
  workTitle: `Item ${assignmentId}`,
  dueDate,
  status: null,
  effortHours: null,
  ...extra,
});

describe("myWorkGroupOf", () => {
  it.each([
    ["2026-12-09", "overdue"],
    ["2026-12-10", "today"],
    ["2026-12-11", "thisWeek"],
    ["2026-12-17", "thisWeek"],
    ["2026-12-18", "later"],
    [null, "noDate"],
  ] as const)("puts %s in %s", (due, group) => {
    expect(myWorkGroupOf(due, TODAY)).toBe(group);
  });

  it("counts the week across a month and a year end", () => {
    expect(myWorkGroupOf("2027-01-02", "2026-12-28")).toBe("thisWeek");
    expect(myWorkGroupOf("2027-01-05", "2026-12-28")).toBe("later");
  });
});

describe("groupMyWork", () => {
  it("orders the groups by urgency and leaves out empty ones", () => {
    const groups = groupMyWork(
      [work(1, null), work(2, "2026-12-30"), work(3, "2026-12-01"), work(4, "2026-12-10")],
      TODAY,
    );
    expect(groups.map((g) => g.group)).toEqual(["overdue", "today", "later", "noDate"]);
  });

  it("orders a group by due date, then project, then title, the same way every time", () => {
    const groups = groupMyWork(
      [
        work(1, "2026-12-15", { projectName: "Bridge", workTitle: "B" }),
        work(2, "2026-12-12", { projectName: "Clinic", workTitle: "A" }),
        work(3, "2026-12-15", { projectName: "Bridge", workTitle: "A" }),
        work(4, "2026-12-15", { projectName: "Avenue", workTitle: "Z" }),
        work(5, "2026-12-15", { projectId: null, projectName: null, workTitle: "Y" }),
      ],
      TODAY,
    );
    expect(groups[0]?.items.map((i) => i.assignmentId)).toEqual([2, 5, 4, 3, 1]);
  });

  it("returns nothing for no work", () => {
    expect(groupMyWork([], TODAY)).toEqual([]);
  });
});
