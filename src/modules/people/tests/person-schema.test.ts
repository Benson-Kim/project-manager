import { describe, expect, it } from "vitest";
import {
  createPersonInput,
  listPeopleInput,
  mergePeopleInput,
  offboardInput,
  offboardPreviewRowSchema,
  personRowSchema,
  updatePersonInput,
} from "../schemas/person";

const row = {
  PersonId: 4,
  DisplayName: "Jane Wanjiku",
  Email: null,
  UserId: null,
  IsActive: true,
  IsExternal: false,
  RoleTitle: "Site engineer",
  Department: null,
  DefaultWeeklyHours: 37.5,
  DefaultHourlyRate: null,
  RowVer: "88",
};

describe("personRowSchema", () => {
  it("maps the proc's columns, keeping a masked email and rate as null", () => {
    expect(personRowSchema.parse(row)).toEqual({
      personId: 4,
      displayName: "Jane Wanjiku",
      email: null,
      userId: null,
      isActive: true,
      isExternal: false,
      roleTitle: "Site engineer",
      department: null,
      defaultWeeklyHours: 37.5,
      defaultHourlyRate: null,
      rowVer: 88,
      canEdit: false,
      canSetTimeOff: false,
      isMe: false,
    });
  });

  it("drops any column the contract does not name", () => {
    const parsed = personRowSchema.parse({ ...row, PasswordHash: "x" });
    expect(parsed).not.toHaveProperty("PasswordHash");
    expect(Object.keys(parsed)).not.toContain("passwordHash");
  });

  it("refuses a row without a person id", () => {
    expect(personRowSchema.safeParse({ ...row, PersonId: null }).success).toBe(false);
  });
});

describe("listPeopleInput", () => {
  it("turns a blank search into none and leaves people who left out by default", () => {
    expect(listPeopleInput.parse({ search: "  " })).toEqual({
      search: null,
      includeInactive: false,
    });
  });
});

describe("createPersonInput", () => {
  it("fills the defaults: 40 hours, internal, no rate", () => {
    expect(createPersonInput.parse({ displayName: "Ada" })).toEqual({
      displayName: "Ada",
      email: null,
      isExternal: false,
      roleTitle: null,
      department: null,
      defaultWeeklyHours: 40,
      defaultHourlyRate: null,
      reuseByName: false,
    });
  });

  it("reads form strings: a ticked box and numbers typed in", () => {
    expect(
      createPersonInput.parse({
        displayName: "Ada",
        isExternal: "on",
        defaultWeeklyHours: "20.5",
        defaultHourlyRate: "85",
      }),
    ).toMatchObject({ isExternal: true, defaultWeeklyHours: 20.5, defaultHourlyRate: 85 });
  });

  it.each([
    [{ displayName: "" }, "displayName"],
    [{ displayName: "<b>Ada</b>" }, "displayName"],
    [{ displayName: "Ada", email: "not an email" }, "email"],
    [{ displayName: "Ada", defaultWeeklyHours: 169 }, "defaultWeeklyHours"],
    [{ displayName: "Ada", defaultWeeklyHours: -1 }, "defaultWeeklyHours"],
    [{ displayName: "Ada", defaultWeeklyHours: 1.234 }, "defaultWeeklyHours"],
    [{ displayName: "Ada", defaultHourlyRate: -5 }, "defaultHourlyRate"],
  ])("refuses %j on %s", (input, field) => {
    const result = createPersonInput.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0])).toContain(field);
  });
});

describe("updatePersonInput", () => {
  it("needs the person and the version it was read at", () => {
    expect(updatePersonInput.safeParse({ displayName: "Ada" }).success).toBe(false);
    expect(
      updatePersonInput.parse({ displayName: "Ada", personId: "4", rowVer: "9" }),
    ).toMatchObject({ personId: 4, rowVer: 9 });
  });
});

describe("mergePeopleInput", () => {
  it("refuses merging a person into themselves", () => {
    const result = mergePeopleInput.safeParse({ sourcePersonId: 3, targetPersonId: 3, rowVer: 1 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["targetPersonId"]);
  });
});

describe("offboardInput", () => {
  const base = { personId: 5, rowVer: 2, deactivateUser: true };

  it("takes one entry per project, null where the work is left open", () => {
    expect(
      offboardInput.parse({
        ...base,
        reassignments: [
          { projectId: 1, replacementPersonId: 8 },
          { projectId: 2, replacementPersonId: null },
        ],
      }).reassignments,
    ).toEqual([
      { projectId: 1, replacementPersonId: 8 },
      { projectId: 2, replacementPersonId: null },
    ]);
  });

  it("refuses handing the work to the person who is leaving", () => {
    expect(
      offboardInput.safeParse({
        ...base,
        reassignments: [{ projectId: 1, replacementPersonId: 5 }],
      }).success,
    ).toBe(false);
  });

  it("refuses the same project twice", () => {
    expect(
      offboardInput.safeParse({
        ...base,
        reassignments: [
          { projectId: 1, replacementPersonId: 8 },
          { projectId: 1, replacementPersonId: null },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("offboardPreviewRowSchema", () => {
  it("maps a register's open count in one project", () => {
    expect(
      offboardPreviewRowSchema.parse({
        ProjectId: 3,
        ProjectName: "Clinic",
        EntityName: "app.RiskIssue",
        OpenCount: "4",
      }),
    ).toEqual({ projectId: 3, projectName: "Clinic", entityName: "app.RiskIssue", openCount: 4 });
  });
});
