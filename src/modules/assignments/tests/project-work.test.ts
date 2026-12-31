import { describe, expect, it } from "vitest";

import { MY_WORK_LIMIT, myWorkByProject, plainTitle } from "../my-work";
import type { Assignment } from "../schemas/assignment";

const item = (overrides: Partial<Assignment> = {}): Assignment => ({
  assignmentId: 1,
  projectId: 2,
  projectName: "Clinic",
  entityName: "app.TodoItem",
  entityId: 30,
  workTitle: "Order the beds",
  dueDate: null,
  status: "Open",
  effortHours: null,
  ...overrides,
});

const risk = (workTitle: string) => plainTitle(item({ entityName: "app.RiskIssue", workTitle }));

describe("a piece of work's title", () => {
  it("reads a risk's rich text as words", () => {
    expect(risk("<p>Beds <strong>late</strong> &amp; costly</p>")).toBe("Beds late & costly");
  });

  it("drops a tag the length limit cut in half", () => {
    expect(risk('<p>Supplier <a href="https://exa')).toBe("Supplier");
  });

  it("keeps a less-than sign that is not a tag", () => {
    expect(risk("Load < 5 seconds")).toBe("Load < 5 seconds");
  });

  it("leaves other titles as they were typed", () => {
    expect(plainTitle(item({ workTitle: "Use <b> tags" }))).toBe("Use <b> tags");
  });
});

describe("open work counted by project", () => {
  it("counts open and overdue work and offers the two soonest", () => {
    const work = myWorkByProject(
      [
        item({ assignmentId: 1, workTitle: "Undated" }),
        item({ assignmentId: 2, dueDate: "2026-12-20", workTitle: "Later" }),
        item({ assignmentId: 3, dueDate: "2026-12-01", workTitle: "Late" }),
        item({ assignmentId: 4, projectId: 5 }),
        item({ assignmentId: 5, projectId: null }),
      ],
      "2026-12-10",
    );
    expect(Object.keys(work!)).toEqual(["2", "5"]);
    expect(work![2]).toMatchObject({ open: 3, overdue: 1 });
    expect(work![2]!.next.map((n) => n.title)).toEqual(["Late", "Later"]);
    expect(work![2]!.next[0]!.href).toBe("/projects/2/todos?id=30");
  });

  it("makes no count from an answer that may be cut short", () => {
    const full = Array.from({ length: MY_WORK_LIMIT }, (_, i) => item({ assignmentId: i + 1 }));
    expect(myWorkByProject(full, "2026-12-10")).toBeNull();
    expect(myWorkByProject(full.slice(1), "2026-12-10")![2]!.open).toBe(MY_WORK_LIMIT - 1);
  });
});
