import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
const execProcSets = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
  execProcSets: (...args: unknown[]) => execProcSets(...args) as Promise<unknown[][]>,
}));

import { getWorkload, listMyAssignments } from "../repository/assignments";
import { assignedEntity, assignmentHref, assignmentRowSchema } from "../schemas/assignment";
import { workloadInput } from "../schemas/workload";

const ACTOR = 7;

beforeEach(() => {
  execProc.mockReset();
  execProcSets.mockReset();
});

describe("assignmentRowSchema", () => {
  it("maps the index row and reads a DATE as its day", () => {
    expect(
      assignmentRowSchema.parse({
        AssignmentId: 1,
        ProjectId: 2,
        ProjectName: "Clinic",
        EntityName: "app.RiskIssue",
        EntityId: 30,
        WorkTitle: "Supplier late",
        DueDate: new Date("2026-12-24T00:00:00Z"),
        Status: "Open",
        EffortHours: 3.5,
      }),
    ).toEqual({
      assignmentId: 1,
      projectId: 2,
      projectName: "Clinic",
      entityName: "app.RiskIssue",
      entityId: 30,
      workTitle: "Supplier late",
      dueDate: "2026-12-24",
      status: "Open",
      effortHours: 3.5,
    });
  });
});

describe("assignmentHref", () => {
  it.each([
    ["app.RiskIssue", "/projects/2/risks-issues?id=30"],
    ["TodoItem", "/projects/2/todos?id=30"],
    ["app.KeyDeliverable", "/projects/2/deliverables?d=30"],
    ["app.MeetingActionItem", "/projects/2/meetings"],
    ["app.ResponsibilityAssignment", "/projects/2/responsibility"],
    ["app.SomethingNew", "/projects/2"],
  ])("links %s to %s", (entityName, href) => {
    expect(assignmentHref({ projectId: 2, entityName, entityId: 30 })).toBe(href);
  });

  it("knows a register with or without its schema, and nothing else", () => {
    expect(assignedEntity("app.Decision")).toBe("Decision");
    expect(assignedEntity("Decision")).toBe("Decision");
    expect(assignedEntity("dbo.Decision")).toBeNull();
  });
});

describe("assignments repository", () => {
  it("reads the actor's own work, open only unless asked", async () => {
    execProc.mockResolvedValue([]);
    await listMyAssignments({}, ACTOR);
    expect(execProc).toHaveBeenCalledWith("usp_Assignment_ListForMe", {
      ActorUserId: ACTOR,
      IncludeDone: false,
    });
  });

  it("reads both heatmap sets with the window and project", async () => {
    execProcSets.mockResolvedValue([
      [
        {
          PersonId: 3,
          DisplayName: "Jane",
          WeekStart: new Date("2026-12-07T00:00:00Z"),
          CapacityHours: 32,
          DemandHours: 40,
          ActualHours: 6,
          UnestimatedCount: 1,
          Band: "over",
        },
      ],
      [
        {
          PersonId: 3,
          WeekStart: "2026-12-07",
          ProjectId: null,
          ProjectName: "should not show",
          DemandHours: 12,
        },
      ],
    ]);
    const workload = await getWorkload(
      { from: "2026-12-07", to: "2027-01-31", projectId: 5 },
      ACTOR,
    );
    expect(execProcSets).toHaveBeenCalledWith("usp_Resource_WorkloadHeatmap", {
      ActorUserId: ACTOR,
      From: "2026-12-07",
      To: "2027-01-31",
      ProjectId: 5,
    });
    expect(workload.cells[0]).toMatchObject({ weekStart: "2026-12-07", band: "over" });
    expect(workload.splits[0]).toEqual({
      personId: 3,
      weekStart: "2026-12-07",
      projectId: null,
      projectName: null,
      demandHours: 12,
    });
  });

  it("refuses a band the contract does not name", async () => {
    execProcSets.mockResolvedValue([
      [
        {
          PersonId: 3,
          DisplayName: "Jane",
          WeekStart: "2026-12-07",
          CapacityHours: 32,
          DemandHours: 40,
          ActualHours: 0,
          UnestimatedCount: 0,
          Band: "red",
        },
      ],
      [],
    ]);
    await expect(getWorkload({ from: "2026-12-07", to: "2026-12-13" }, ACTOR)).rejects.toThrow();
  });
});

describe("workloadInput", () => {
  it("refuses a window that runs backwards or longer than half a year", () => {
    expect(workloadInput.safeParse({ from: "2026-12-10", to: "2026-12-01" }).success).toBe(false);
    expect(workloadInput.safeParse({ from: "2026-01-01", to: "2026-12-31" }).success).toBe(false);
    expect(workloadInput.parse({ from: "2026-12-07", to: "2026-12-13" }).projectId).toBeNull();
  });
});
