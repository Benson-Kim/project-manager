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
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import { captureBaselineAction, deleteBaselineAction, readBaselineAction } from "../actions";
import {
  captureBaseline,
  deleteBaseline,
  getBaselineItems,
  listBaselines,
} from "../repository/baselines";
import { baselineVariance } from "../schemas/baseline";
import { calendarFor, EVERY_DAY } from "../schemas/work-calendar";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

function baselineRow(overrides: Record<string, unknown> = {}) {
  return {
    ProjectBaselineId: 3,
    ProjectId: 24,
    Name: "Approved plan",
    CapturedAtUtc: new Date("2026-03-01T09:00:00Z"),
    CapturedBy: 7,
    CapturedByName: "Maggy Yerlan",
    AuthorisedFinancialBudget: 125000.5,
    ItemCount: 12,
    RowVer: "4001",
    ...overrides,
  };
}

function itemRow(overrides: Record<string, unknown> = {}) {
  return {
    ProjectBaselineId: 3,
    KeyDeliverableId: 7,
    PlannedStart: d("2026-03-02"),
    PlannedEnd: d("2026-03-20"),
    PlannedHours: 40,
    PlannedBudget: 5000,
    IsMilestone: false,
    IsSummary: false,
    PercentComplete: 10,
    IsDeletedSince: false,
    ...overrides,
  };
}

describe("baselines repository", () => {
  beforeEach(() => execProc.mockReset());

  it("lists a project's baselines with the actor, coercing the row version", async () => {
    execProc.mockResolvedValue([
      baselineRow(),
      baselineRow({ ProjectBaselineId: 2, Name: "First" }),
    ]);
    const rows = await listBaselines(24, 7);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectBaseline_List", {
      ProjectId: 24,
      ActorUserId: 7,
    });
    expect(rows.map((r) => [r.ProjectBaselineId, r.RowVer])).toEqual([
      [3, 4001],
      [2, 4001],
    ]);
  });

  it("reads a budget hidden from a reader without financials as none", async () => {
    execProc.mockResolvedValue([baselineRow({ AuthorisedFinancialBudget: null })]);
    expect((await listBaselines(24, 7))[0]!.AuthorisedFinancialBudget).toBeNull();
  });

  it("captures under a trimmed name, mapping each parameter", async () => {
    execProc.mockResolvedValue([baselineRow()]);
    const row = await captureBaseline({ projectId: 24, name: "  Approved plan  " }, 7);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectBaseline_Capture", {
      ProjectId: 24,
      Name: "Approved plan",
      ActorUserId: 7,
    });
    expect(row.ItemCount).toBe(12);
  });

  it("refuses a blank or overlong name, or an unknown field, before touching the database", async () => {
    await expect(captureBaseline({ projectId: 24, name: "   " }, 7)).rejects.toThrow();
    await expect(captureBaseline({ projectId: 24, name: "x".repeat(201) }, 7)).rejects.toThrow();
    await expect(
      captureBaseline({ projectId: 24, name: "Plan", capturedBy: 1 } as never, 7),
    ).rejects.toThrow();
    expect(execProc).not.toHaveBeenCalled();
  });

  it("deletes with the row version, then lists the project the proc names", async () => {
    execProc.mockResolvedValueOnce([{ ProjectId: 24 }]).mockResolvedValueOnce([]);
    const result = await deleteBaseline({ baselineId: 3, rowVer: 4001 }, 7);
    expect(execProc.mock.calls[0]).toEqual([
      "usp_ProjectBaseline_Delete",
      { ProjectBaselineId: 3, RowVer: 4001, ActorUserId: 7 },
    ]);
    expect(execProc.mock.calls[1]).toEqual([
      "usp_ProjectBaseline_List",
      { ProjectId: 24, ActorUserId: 7 },
    ]);
    expect(result).toEqual({ projectId: 24, baselines: [] });
  });

  it("reads a baseline's items, a summary with no effort or budget of its own", async () => {
    execProc.mockResolvedValue([
      itemRow(),
      itemRow({
        KeyDeliverableId: 8,
        PlannedHours: null,
        PlannedBudget: null,
        IsSummary: true,
        IsDeletedSince: true,
      }),
    ]);
    const items = await getBaselineItems({ baselineId: 3 }, 7);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectBaseline_GetById", {
      ProjectBaselineId: 3,
      ActorUserId: 7,
    });
    expect(items[0]).toEqual({
      id: 7,
      start: d("2026-03-02"),
      end: d("2026-03-20"),
      plannedHours: 40,
      plannedBudget: 5000,
      isMilestone: false,
      isSummary: false,
      percentComplete: 10,
      deletedSince: false,
    });
    expect(items[1]).toMatchObject({
      id: 8,
      isSummary: true,
      plannedHours: null,
      deletedSince: true,
    });
  });

  it("refuses a snapshot row the database could not have stored", async () => {
    execProc.mockResolvedValue([itemRow({ PercentComplete: 120 })]);
    await expect(getBaselineItems({ baselineId: 3 }, 7)).rejects.toThrow();
  });
});

describe("baseline actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
  });

  it("capture answers with the new baseline and the project's list", async () => {
    execProc
      .mockResolvedValueOnce([baselineRow()])
      .mockResolvedValueOnce([baselineRow(), baselineRow({ ProjectBaselineId: 2 })]);
    const result = await captureBaselineAction({ projectId: 24, name: "Approved plan" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.captured.ProjectBaselineId).toBe(3);
      expect(result.data.baselines).toHaveLength(2);
    }
  });

  it("capture surfaces the proc's refusal on a project the actor may not plan", async () => {
    execProc.mockRejectedValue(
      new AppError("FORBIDDEN_ROW", "Your access to this project does not allow this"),
    );
    const result = await captureBaselineAction({ projectId: 99, name: "Other plan" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("FORBIDDEN_ROW");
  });

  it("capture refuses a field the form does not have, so the snapshot owner cannot be forged", async () => {
    const result = await captureBaselineAction({
      projectId: 24,
      name: "Plan",
      capturedBy: 1,
    } as never);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");
    expect(execProc).not.toHaveBeenCalled();
  });

  it("delete maps a stale row version to CONFLICT", async () => {
    execProc.mockRejectedValue(new AppError("CONFLICT", "Baseline was modified by someone else"));
    const result = await deleteBaselineAction({ baselineId: 3, rowVer: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFLICT");
  });

  it("read maps a baseline that is gone, or another project's, to NOT_FOUND", async () => {
    execProc.mockRejectedValue(new AppError("NOT_FOUND", "Baseline not found"));
    const result = await readBaselineAction({ baselineId: 404 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_FOUND");
  });

  it("refuses everything without a session", async () => {
    session = null;
    const result = await readBaselineAction({ baselineId: 3 });
    expect(result.ok).toBe(false);
    expect(execProc).not.toHaveBeenCalled();
  });
});

describe("baselineVariance", () => {
  it("counts the moves in working days, later positive, and none where a side is undated", () => {
    const monFri = calendarFor("MonFri", 62, []);
    const base = { start: d("2026-01-02"), end: d("2026-01-07") };
    expect(
      baselineVariance({ start: d("2026-01-05"), end: d("2026-01-05") }, base, monFri),
    ).toEqual({ startDays: 1, endDays: -2 });
    expect(baselineVariance({ start: d("2026-01-05"), end: null }, base, EVERY_DAY)).toEqual({
      startDays: 3,
      endDays: null,
    });
  });
});
