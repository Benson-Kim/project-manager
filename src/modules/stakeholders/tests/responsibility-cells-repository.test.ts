import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...a: unknown[]) => execProc(...a) as Promise<unknown[]>,
  execProcSets: vi.fn(),
}));

import { setResponsibilityCells } from "../repository/responsibility";

const write = (
  stakeholderId: number,
  roleCode: string | null,
  expectedRoleCode: string | null,
) => ({
  row: { kind: "WbsItem" as const, keyDeliverableId: 5 },
  stakeholderId,
  roleCode,
  expectedRoleCode,
});

const input = (writes: ReturnType<typeof write>[]) => ({ projectId: 1, matrixId: 2, writes });

describe("setResponsibilityCells", () => {
  beforeEach(() => {
    execProc.mockReset();
  });

  it("batches every cell into a single atomic usp_ResponsibilityAssignment_SetBatch call", async () => {
    execProc.mockResolvedValue([
      { RoleCode: null, KeyDeliverableRowVer: null },
      { RoleCode: "A", KeyDeliverableRowVer: 42 },
    ]);
    const out = await setResponsibilityCells(input([write(3, null, "A"), write(4, "A", null)]), 9);
    expect(execProc).toHaveBeenCalledTimes(1);
    expect(execProc).toHaveBeenCalledWith("usp_ResponsibilityAssignment_SetBatch", {
      ProjectId: 1,
      ResponsibilityMatrixId: 2,
      WritesJson: JSON.stringify([
        {
          keyDeliverableId: 5,
          decisionId: null,
          stakeholderId: 3,
          roleCode: null,
          expectedRoleCode: "A",
        },
        {
          keyDeliverableId: 5,
          decisionId: null,
          stakeholderId: 4,
          roleCode: "A",
          expectedRoleCode: null,
        },
      ]),
      ActorUserId: 9,
    });
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual({ roleCode: "A", keyDeliverableRowVer: 42 });
  });

  it("propagates proc conflict errors so the caller rolls back/refreshes", async () => {
    execProc.mockRejectedValueOnce(new Error("CONFLICT"));
    await expect(
      setResponsibilityCells(
        input([write(3, null, "A"), write(4, "A", null), write(5, "A", null)]),
        9,
      ),
    ).rejects.toThrow("CONFLICT");
    expect(execProc).toHaveBeenCalledTimes(1);
  });

  it("refuses an empty change", async () => {
    await expect(setResponsibilityCells(input([]), 9)).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });

  it("allows up to 250 writes (matching usp_ResponsibilityAssignment_SetBatch) and rejects 251", async () => {
    const writes250 = Array.from({ length: 250 }, (_, i) => write(i + 1, "R", null));
    execProc.mockResolvedValue(writes250.map(() => ({ RoleCode: "R", KeyDeliverableRowVer: 10 })));
    const out = await setResponsibilityCells(input(writes250), 9);
    expect(out).toHaveLength(250);
    expect(execProc).toHaveBeenCalledTimes(1);

    execProc.mockClear();
    const writes251 = Array.from({ length: 251 }, (_, i) => write(i + 1, "R", null));
    await expect(setResponsibilityCells(input(writes251), 9)).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });
});
