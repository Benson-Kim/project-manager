import { describe, expect, it } from "vitest";
import { offboardProjects, reassignmentPlan } from "../offboard";
import type { Person } from "../schemas/person";
import { leaveTargets } from "../team";

describe("offboardProjects", () => {
  it("folds the preview into one entry per project with its total", () => {
    const projects = offboardProjects([
      { projectId: 2, projectName: "Clinic", entityName: "app.TodoItem", openCount: 3 },
      { projectId: 1, projectName: "Bridge", entityName: "app.RiskIssue", openCount: 1 },
      { projectId: 2, projectName: "Clinic", entityName: "app.KeyDeliverable", openCount: 2 },
    ]);
    expect(projects).toEqual([
      {
        projectId: 2,
        projectName: "Clinic",
        total: 5,
        counts: [
          { entityName: "app.TodoItem", openCount: 3 },
          { entityName: "app.KeyDeliverable", openCount: 2 },
        ],
      },
      {
        projectId: 1,
        projectName: "Bridge",
        total: 1,
        counts: [{ entityName: "app.RiskIssue", openCount: 1 }],
      },
    ]);
  });

  it("leaves out registers and projects with nothing open", () => {
    expect(
      offboardProjects([
        { projectId: 2, projectName: "Clinic", entityName: "app.TodoItem", openCount: 0 },
      ]),
    ).toEqual([]);
  });
});

describe("reassignmentPlan", () => {
  it("asks for every project, leaving unpicked ones unassigned", () => {
    const projects = offboardProjects([
      { projectId: 1, projectName: "A", entityName: "app.TodoItem", openCount: 1 },
      { projectId: 2, projectName: "B", entityName: "app.TodoItem", openCount: 1 },
    ]);
    expect(reassignmentPlan(projects, new Map([[2, 9]]))).toEqual([
      { projectId: 1, replacementPersonId: null },
      { projectId: 2, replacementPersonId: 9 },
    ]);
  });
});

const person = (personId: number, displayName: string, extra: Partial<Person> = {}): Person => ({
  personId,
  displayName,
  email: null,
  userId: null,
  isActive: true,
  isExternal: false,
  roleTitle: null,
  department: null,
  defaultWeeklyHours: 40,
  defaultHourlyRate: null,
  canEdit: false,
  canSetTimeOff: false,
  isMe: false,
  rowVer: 1,
  ...extra,
});

describe("leaveTargets", () => {
  const people = [
    person(1, "Manager", { userId: 7 }),
    person(2, "Wanjiku", { userId: 12 }),
    person(3, "Otieno"),
    person(4, "Left", { userId: 13, isActive: false }),
    person(5, "Elsewhere", { userId: 20 }),
  ];

  it("offers the team by person link or account, never the manager themselves", () => {
    expect(
      leaveTargets(
        people,
        [{ userId: 7 }, { userId: 12 }, { userId: null, personId: 3 }, { userId: 13 }],
        7,
      ),
    ).toEqual([
      { personId: 3, name: "Otieno" },
      { personId: 2, name: "Wanjiku" },
    ]);
  });

  it("never matches a team member by name alone", () => {
    expect(leaveTargets(people, [{ userId: null, personId: null }], 7)).toEqual([]);
  });

  it("gives an administrator's whole directory when there is no team", () => {
    expect(leaveTargets(people, null, 7).map((p) => p.personId)).toEqual([5, 3, 2]);
  });
});
