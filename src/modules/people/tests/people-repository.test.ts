import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import {
  createPerson,
  getPerson,
  listPeople,
  mergePeople,
  offboardPerson,
  previewOffboard,
  updatePerson,
} from "../repository/people";

const ACTOR = 7;

const personRow = {
  PersonId: 4,
  DisplayName: "Jane",
  Email: "jane@example.test",
  UserId: 12,
  IsActive: true,
  IsExternal: false,
  RoleTitle: null,
  Department: null,
  DefaultWeeklyHours: 40,
  DefaultHourlyRate: 90,
  RowVer: "5",
};

beforeEach(() => execProc.mockReset());

describe("people repository", () => {
  it("lists through usp_Person_List with the search and the left-out flag", async () => {
    execProc.mockResolvedValue([personRow]);
    const people = await listPeople({ search: " Jan ", includeInactive: true }, ACTOR);
    expect(execProc).toHaveBeenCalledWith("usp_Person_List", {
      ActorUserId: ACTOR,
      Search: "Jan",
      IncludeInactive: true,
    });
    expect(people[0]).toMatchObject({ personId: 4, displayName: "Jane", rowVer: 5 });
  });

  it("reads one person, and says not found when the proc returns nothing", async () => {
    execProc.mockResolvedValueOnce([personRow]);
    expect((await getPerson(4, ACTOR)).personId).toBe(4);
    expect(execProc).toHaveBeenCalledWith("usp_Person_GetById", {
      ActorUserId: ACTOR,
      PersonId: 4,
    });
    execProc.mockResolvedValueOnce([]);
    await expect(getPerson(99, ACTOR)).rejects.toBeInstanceOf(AppError);
  });

  it("creates with every contract parameter, in the proc's names", async () => {
    execProc.mockResolvedValue([{ PersonId: 9, RowVer: "1" }]);
    const result = await createPerson(
      { displayName: "Sam", email: "", defaultWeeklyHours: 30, defaultHourlyRate: "" },
      ACTOR,
    );
    expect(execProc).toHaveBeenCalledWith("usp_Person_Create", {
      ActorUserId: ACTOR,
      DisplayName: "Sam",
      Email: null,
      IsExternal: false,
      RoleTitle: null,
      Department: null,
      DefaultWeeklyHours: 30,
      DefaultHourlyRate: null,
      ReuseByName: false,
    });
    expect(result).toEqual({ personId: 9, rowVer: 1 });
  });

  it("updates with the person and its version appended", async () => {
    execProc.mockResolvedValue([{ PersonId: 4, RowVer: "6" }]);
    await updatePerson({ displayName: "Jane W", personId: 4, rowVer: 5 }, ACTOR);
    expect(execProc).toHaveBeenCalledWith(
      "usp_Person_Update",
      expect.objectContaining({
        DisplayName: "Jane W",
        PersonId: 4,
        RowVer: 5,
        ActorUserId: ACTOR,
      }),
    );
  });

  it("merges the source into the target with the source's version", async () => {
    execProc.mockResolvedValue([]);
    expect(await mergePeople({ sourcePersonId: 3, targetPersonId: 4, rowVer: 2 }, ACTOR)).toEqual({
      personId: 4,
    });
    expect(execProc).toHaveBeenCalledWith("usp_Person_Merge", {
      ActorUserId: ACTOR,
      SourcePersonId: 3,
      TargetPersonId: 4,
      RowVer: 2,
    });
  });

  it("previews what a person still holds, per project and register", async () => {
    execProc.mockResolvedValue([
      { ProjectId: 1, ProjectName: "A", EntityName: "app.TodoItem", OpenCount: 2 },
    ]);
    expect(await previewOffboard(4, ACTOR)).toEqual([
      { projectId: 1, projectName: "A", entityName: "app.TodoItem", openCount: 2 },
    ]);
    expect(execProc).toHaveBeenCalledWith("usp_Person_PreviewOffboard", {
      ActorUserId: ACTOR,
      PersonId: 4,
    });
  });

  it("offboards with the reassignments as the JSON the proc reads", async () => {
    execProc.mockResolvedValue([]);
    await offboardPerson(
      {
        personId: 4,
        reassignments: [
          { projectId: 1, replacementPersonId: 8 },
          { projectId: 2, replacementPersonId: null },
        ],
        deactivateUser: true,
        rowVer: 5,
      },
      ACTOR,
    );
    expect(execProc).toHaveBeenCalledWith("usp_Person_Offboard", {
      ActorUserId: ACTOR,
      PersonId: 4,
      Reassignments:
        '[{"projectId":1,"replacementPersonId":8},{"projectId":2,"replacementPersonId":null}]',
      DeactivateUser: true,
      RowVer: 5,
    });
  });

  it("refuses bad input before any proc is called", async () => {
    await expect(
      mergePeople({ sourcePersonId: 4, targetPersonId: 4, rowVer: 1 }, ACTOR),
    ).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });
});
