import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { deleteStakeholder, getStakeholderUsage } from "../repository/stakeholders";
import { deleteStakeholderInput } from "../schemas/stakeholder";

const ACTOR = 7;

beforeEach(() => execProc.mockReset());

describe("stakeholder usage before delete", () => {
  it("reads where the stakeholder is named and keeps only registers that use them", async () => {
    execProc.mockResolvedValue([
      { EntityName: "app.KeyDeliverable", UsageCount: 3 },
      { EntityName: "app.Decision", UsageCount: 0 },
      { EntityName: "app.ResponsibilityAssignment", UsageCount: "2" },
    ]);
    expect(await getStakeholderUsage(4, ACTOR)).toEqual([
      { entityName: "app.KeyDeliverable", usageCount: 3 },
      { entityName: "app.ResponsibilityAssignment", usageCount: 2 },
    ]);
    expect(execProc).toHaveBeenCalledWith("usp_Stakeholder_GetUsage", {
      ActorUserId: ACTOR,
      StakeholderId: 4,
    });
  });

  it("deletes with the stakeholder who takes the work", async () => {
    execProc.mockResolvedValue([]);
    await deleteStakeholder(4, 2, ACTOR, 9);
    expect(execProc).toHaveBeenCalledWith("usp_Stakeholder_Delete", {
      StakeholderId: 4,
      RowVer: 2,
      ActorUserId: ACTOR,
      ReassignToStakeholderId: 9,
    });
  });

  it("deletes an unused stakeholder with nobody to take over", async () => {
    execProc.mockResolvedValue([]);
    await deleteStakeholder(4, 2, ACTOR);
    expect(execProc).toHaveBeenCalledWith(
      "usp_Stakeholder_Delete",
      expect.objectContaining({ ReassignToStakeholderId: null }),
    );
  });

  it("refuses handing the work to the stakeholder being deleted", () => {
    expect(
      deleteStakeholderInput.safeParse({ stakeholderId: 4, rowVer: 2, reassignToStakeholderId: 4 })
        .success,
    ).toBe(false);
    expect(deleteStakeholderInput.parse({ stakeholderId: 4, rowVer: 2 })).toEqual({
      stakeholderId: 4,
      rowVer: 2,
    });
  });
});
