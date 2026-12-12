import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

let session: Session | null = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: async () => {
      if (!session) {
        const { AppError } = await import("@/lib/errors");
        throw new AppError("UNAUTHENTICATED", "Sign in to continue");
      }
      return session;
    },
  },
}));

const execProc = vi.fn();
const execProcSets = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
  execProcSets: (...args: unknown[]) => execProcSets(...args) as Promise<unknown[][]>,
}));

import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { setCharterEstimateAction, syncLinesFromWbsAction } from "../actions";
import { getEvmSnapshot, getReconciliation } from "../repository/financials";

/** usp_Financial_GetReconciliation for project 2: charter 1000, WBS 1100, budget 1200. */
function reconciliationSets(mixed = false): unknown[][] {
  return [
    [
      {
        ProjectId: 2,
        CharterFinancingCost: 1000,
        CharterRecurrentCost: null,
        WbsTotalBudget: 1100,
        CurrencyCode: mixed ? null : "CAD",
        MixedCurrency: mixed,
        FinancialCount: 1,
        RowVer: "9",
      },
    ],
    [
      {
        FinancialId: 4,
        Title: "Budget",
        CurrencyCode: "CAD",
        Budget: 1200,
        BudgetIncludesTax: false,
        FirstFiscalYear: 2023,
        HorizonYears: 2,
        EscalationRate: 0,
        LinkedLines: 0,
        OutOfSyncLines: 0,
      },
    ],
    [],
    [],
    [],
  ];
}

describe("budget control actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    execProcSets.mockReset();
  });

  it("syncs a financial's linked lines as the signed-in user", async () => {
    execProc.mockResolvedValue([{ Updated: 2, Unchanged: 1, Skipped: 0 }]);
    expect(await syncLinesFromWbsAction({ financialId: 4 })).toEqual({
      ok: true,
      data: { updated: 2, unchanged: 1, skipped: 0 },
    });
    expect(execProc).toHaveBeenLastCalledWith("usp_FinancialLine_SyncFromWbs", {
      FinancialId: 4,
      ActorUserId: 7,
    });
  });

  it("passes the proc's refusal on: another project's financial, or one without access", async () => {
    execProc.mockRejectedValue(new AppError("FORBIDDEN_ROW", "nope"));
    expect(await syncLinesFromWbsAction({ financialId: 99 })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN_ROW" },
    });
    execProc.mockRejectedValue(new AppError("NOT_FOUND", "gone"));
    expect(await syncLinesFromWbsAction({ financialId: 98 })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await syncLinesFromWbsAction({ financialId: 0 })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
  });

  it("copies the figure it reads itself into the charter, never one from the browser", async () => {
    execProcSets.mockResolvedValue(reconciliationSets());
    execProc.mockResolvedValue([
      { ProjectId: 2, FinancingCost: 1100, RecurrentCost: null, RowVer: "10" },
    ]);
    const result = await setCharterEstimateAction({
      projectId: 2,
      source: "wbs",
      rowVer: 9,
      amount: "1",
    } as never);
    expect(result).toEqual({ ok: true, data: { projectId: 2, rowVer: 10 } });
    expect(execProcSets).toHaveBeenLastCalledWith("usp_Financial_GetReconciliation", {
      ProjectId: 2,
      ActorUserId: 7,
    });
    expect(execProc).toHaveBeenLastCalledWith("usp_Project_SetCharterEstimate", {
      ProjectId: 2,
      FinancingCost: "1100.00",
      RowVer: 9,
      ActorUserId: 7,
    });
  });

  it("refuses an unknown figure, mixed currencies, a project it cannot read and a stale charter", async () => {
    // The reason is logged; the reader sees the app's own copy for a refusal, as for any proc's.
    execProcSets.mockResolvedValue(reconciliationSets(true));
    expect(await setCharterEstimateAction({ projectId: 2, source: "planned", rowVer: 9 })).toEqual({
      ok: false,
      error: { code: "VALIDATION", message: messages.errors.rejected },
    });
    expect(execProc).not.toHaveBeenCalled();

    execProcSets.mockResolvedValue([[]]);
    expect(
      await setCharterEstimateAction({ projectId: 3, source: "wbs", rowVer: 9 }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    execProcSets.mockRejectedValue(new AppError("FORBIDDEN_ROW", "nope"));
    expect(
      await setCharterEstimateAction({ projectId: 4, source: "wbs", rowVer: 9 }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN_ROW" } });

    execProcSets.mockResolvedValue(reconciliationSets());
    execProc.mockRejectedValue(new AppError("CONFLICT", "stale"));
    expect(
      await setCharterEstimateAction({ projectId: 2, source: "authorised", rowVer: 8 }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(execProc.mock.lastCall![1]).toMatchObject({ FinancingCost: "1200.00", RowVer: 8 });
  });

  it("asks for a session", async () => {
    session = null;
    expect(await syncLinesFromWbsAction({ financialId: 4 })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(execProc).not.toHaveBeenCalled();
  });
});

describe("budget control reads", () => {
  beforeEach(() => execProcSets.mockReset());

  it("reads the reconciliation and the earned value with explicit parameters", async () => {
    execProcSets.mockResolvedValue(reconciliationSets());
    expect(await getReconciliation(2, 7)).toMatchObject({ authorised: "1200.00", planned: "0.00" });

    execProcSets.mockResolvedValue([]);
    expect(await getEvmSnapshot(2, "2026-12-10", 7)).toBeNull();
    expect(execProcSets).toHaveBeenLastCalledWith("usp_Financial_GetEvmSnapshot", {
      ProjectId: 2,
      AsOfDate: "2026-12-10",
      ActorUserId: 7,
    });
  });
});
