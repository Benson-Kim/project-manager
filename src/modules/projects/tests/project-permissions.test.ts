import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import {
  choicesFrom,
  choicesFromTemplate,
  isReadDenied,
  overridesFrom,
  syncExternalForUser,
  withChoice,
} from "../components/permission-matrix";
import { listPermissionTemplates } from "../repository/permission-templates";
import { getProjectPermissions } from "../repository/project-access";
import { listProjectPermissions, setProjectPermissions } from "../repository/project-permissions";

describe("team permission overrides (ADR-0024)", () => {
  beforeEach(() => execProc.mockReset());

  it("lists every member's overrides by user", async () => {
    execProc.mockResolvedValue([
      { UserId: 4, Module: "parking-lot", Verb: "create", Allowed: false },
      { UserId: 4, Module: "keywords", Verb: "delete", Allowed: true },
      { UserId: 5, Module: "todo-items", Verb: "update", Allowed: true },
    ]);
    const byUser = await listProjectPermissions(2, 3);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectPermission_List", {
      ProjectId: 2,
      ActorUserId: 3,
    });
    expect(byUser[4]).toEqual([
      { module: "parking-lot", verb: "create", allowed: false },
      { module: "keywords", verb: "delete", allowed: true },
    ]);
    expect(byUser[5]).toHaveLength(1);
  });

  it("saves one person's overrides as JSON", async () => {
    execProc.mockResolvedValue([{ UserId: 4, Module: "keywords", Verb: "delete", Allowed: true }]);
    const saved = await setProjectPermissions(
      {
        projectId: 2,
        userId: 4,
        overrides: [{ module: "keywords", verb: "delete", allowed: true }],
      },
      3,
    );
    expect(execProc).toHaveBeenCalledWith("usp_ProjectPermission_Set", {
      ProjectId: 2,
      UserId: 4,
      OverridesJson: '[{"module":"keywords","verb":"delete","allowed":true}]',
      ActorUserId: 3,
    });
    expect(saved).toEqual([{ module: "keywords", verb: "delete", allowed: true }]);
  });

  it("sends the access level only when one is given", async () => {
    execProc.mockResolvedValue([]);
    await setProjectPermissions({ projectId: 2, userId: 4, overrides: [] }, 3);
    expect(execProc.mock.lastCall?.[1]).not.toHaveProperty("AccessLevel");
    await setProjectPermissions(
      { projectId: 2, userId: 4, overrides: [], accessLevel: "Viewer" },
      3,
    );
    expect(execProc.mock.lastCall?.[1]).toMatchObject({ AccessLevel: "Viewer" });
    await expect(
      setProjectPermissions(
        // @ts-expect-error — not an access level
        { projectId: 2, userId: 4, overrides: [], accessLevel: "Owner" },
        3,
      ),
    ).rejects.toThrow();
    expect(execProc).toHaveBeenCalledTimes(2);
  });

  it("rejects a non-overridable section or a repeated cell before the database", async () => {
    await expect(
      setProjectPermissions(
        {
          projectId: 2,
          userId: 4,
          // @ts-expect-error — the charter/team ("projects") never takes overrides
          overrides: [{ module: "projects", verb: "update", allowed: true }],
        },
        3,
      ),
    ).rejects.toThrow();
    await expect(
      setProjectPermissions(
        {
          projectId: 2,
          userId: 4,
          overrides: [
            { module: "keywords", verb: "create", allowed: true },
            { module: "keywords", verb: "create", allowed: false },
          ],
        },
        3,
      ),
    ).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });

  it("page permissions apply the actor's own overrides from usp_Project_GetAccess", async () => {
    execProc.mockResolvedValue([
      {
        AccessLevel: "Viewer",
        OverridesJson: '[{"Module":"keywords","Verb":"create","Allowed":true}]',
      },
    ]);
    const allows = await getProjectPermissions(77, 5);
    expect(allows("keywords:create")).toBe(true);
    expect(allows("keywords:update")).toBe(false);
  });
});

describe("permission dialog state", () => {
  it("keeps only the cells that differ from the level", () => {
    const choices = choicesFrom([{ module: "parking-lot", verb: "create", allowed: false }]);
    expect(choices).toEqual({ "parking-lot:create": "deny" });
    // Allowing what a Contributor already may do is no override; denying it is.
    expect(
      overridesFrom("Contributor", {
        "parking-lot:create": "allow",
        "parking-lot:update": "deny",
        "parking-lot:delete": "allow",
        "keywords:create": "",
      }),
    ).toEqual([
      { module: "parking-lot", verb: "update", allowed: false },
      { module: "parking-lot", verb: "delete", allowed: true },
    ]);
  });

  it("denying read keeps the other choices for later and saves only the read denial", () => {
    const start = choicesFrom([
      { module: "financials", verb: "create", allowed: true },
      { module: "financials", verb: "update", allowed: true },
    ]);
    const denied = withChoice(start, "financials", "read", "deny");
    expect(isReadDenied(denied, "financials")).toBe(true);
    expect(overridesFrom("Contributor", denied)).toEqual([
      { module: "financials", verb: "read", allowed: false },
    ]);

    const again = withChoice(denied, "financials", "read", "");
    expect(overridesFrom("Contributor", again)).toEqual([
      { module: "financials", verb: "create", allowed: true },
      { module: "financials", verb: "update", allowed: true },
    ]);

    expect(overridesFrom("Viewer", { "notes:read": "allow" })).toEqual([]);
  });

  it("rejects saving write grants alongside denied read", async () => {
    await expect(
      setProjectPermissions(
        {
          projectId: 2,
          userId: 4,
          overrides: [
            { module: "financials", verb: "read", allowed: false },
            { module: "financials", verb: "create", allowed: true },
          ],
        },
        3,
      ),
    ).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });

  it("syncs isExternal across duplicate roles for one userId", () => {
    const team = [
      { role: "Sponsor", userId: 9, isExternal: false },
      { role: "Auditor", userId: 9, isExternal: false },
      { role: "Team member", userId: 12, isExternal: false },
    ];
    expect(syncExternalForUser(team, 9, true)).toEqual([
      { role: "Sponsor", userId: 9, isExternal: true },
      { role: "Auditor", userId: 9, isExternal: true },
      { role: "Team member", userId: 12, isExternal: false },
    ]);
  });
});

describe("permission presets (usp_PermissionTemplate_List)", () => {
  beforeEach(() => execProc.mockReset());

  it("loads presets, parses OverridesJson, and converts into dialog choices", async () => {
    execProc.mockResolvedValue([
      {
        PermissionTemplateId: 1,
        Name: "External Vendor",
        Description: "Vendor access limited to deliverables and Q&A.",
        DefaultAccessLevel: "Contributor",
        DefaultIsExternal: 1,
        OverridesJson:
          '[{"module":"financials","verb":"read","allowed":false},{"Module":"decisions","Verb":"delete","Allowed":true}]',
        IsBuiltIn: 1,
        SortOrder: 40,
        RowVer: "1",
      },
    ]);
    const templates = await listPermissionTemplates(7);
    expect(execProc).toHaveBeenCalledWith("usp_PermissionTemplate_List", { ActorUserId: 7 });
    expect(templates).toEqual([
      {
        permissionTemplateId: 1,
        name: "External Vendor",
        description: "Vendor access limited to deliverables and Q&A.",
        defaultAccessLevel: "Contributor",
        defaultIsExternal: true,
        overrides: [
          { module: "financials", verb: "read", allowed: false },
          { module: "decisions", verb: "delete", allowed: true },
        ],
        isBuiltIn: true,
        sortOrder: 40,
      },
    ]);
    expect(choicesFromTemplate(templates[0])).toEqual({
      "financials:read": "deny",
      "decisions:delete": "allow",
    });
  });
});
