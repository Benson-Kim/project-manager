import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const revalidatePath = vi.fn();
const updateTag = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  updateTag: (...args: unknown[]) => updateTag(...args),
}));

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
import {
  createDailyActivityAction,
  updateDailyActivityAction,
  setDailyActivityProjectAction,
  deleteDailyActivityAction,
} from "../actions";

function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    DailyActivityId: 10,
    ProjectId: 3,
    ActivityStatusId: 1,
    ActivityStatus: "Not Started",
    Requester: "Alice",
    Task: "Write tests",
    MyActivity: null,
    ActivityDate: null,
    Comments: null,
    RequestDate: new Date("2025-06-01T00:00:00Z"),
    Status: null,
    CompleteDate: null,
    ContactMethod: "Email",
    TimeSpent: 2,
    AssignedTo: "Bob",
    TaskType: "Technical",
    Progress: 50,
    KeyDeliverableId: null,
    BoardCardId: null,
    FinancialLineId: null,
    IsBillable: false,
    HourlyRateSnapshot: null,
    CreatedAtUtc: new Date("2025-06-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: "88",
    ...overrides,
  };
}

describe("daily-activities actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    revalidatePath.mockClear();
  });

  it("create succeeds from FormData", async () => {
    execProc.mockResolvedValue([dbRow()]);
    const fd = new FormData();
    fd.set("projectId", "3");
    fd.set("task", "Write tests");
    const result = await createDailyActivityAction(fd);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.DailyActivityId).toBe(10);
    const [proc, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(proc).toBe("usp_DailyActivity_Create");
    expect(params.ProjectId).toBe(3);
    expect(params.ActorUserId).toBe(7);
  });

  it("create forwards optional numeric fields", async () => {
    execProc.mockResolvedValue([dbRow()]);
    const fd = new FormData();
    fd.set("projectId", "3");
    fd.set("timeSpent", "3");
    fd.set("progress", "80");
    await createDailyActivityAction(fd);
    const [, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(params.TimeSpent).toBe("3.00");
    expect(params.Progress).toBe(80);
  });

  it("create logs hours to the hundredth against the project's items, billable at a rate", async () => {
    execProc.mockResolvedValue([dbRow({ TimeSpent: 1.25, IsBillable: true })]);
    const fd = new FormData();
    fd.set("projectId", "3");
    fd.set("timeSpent", "1.25");
    fd.set("keyDeliverableId", "41");
    fd.set("boardCardId", "");
    fd.set("financialLineId", "8");
    fd.set("isBillable", "on");
    fd.set("hourlyRateSnapshot", "95.5");
    const result = await createDailyActivityAction(fd);
    expect(result.ok).toBe(true);
    const [, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(params).toMatchObject({
      TimeSpent: "1.25",
      KeyDeliverableId: 41,
      BoardCardId: null,
      FinancialLineId: 8,
      IsBillable: true,
      HourlyRateSnapshot: "95.50",
    });
  });

  it("create refuses a third decimal of an hour and a negative rate before the proc", async () => {
    const fd = new FormData();
    fd.set("projectId", "3");
    fd.set("timeSpent", "1.255");
    fd.set("hourlyRateSnapshot", "-1");
    const result = await createDailyActivityAction(fd);
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    if (!result.ok) {
      expect(result.error.fieldErrors?.timeSpent).toBeDefined();
      expect(result.error.fieldErrors?.hourlyRateSnapshot).toBeDefined();
    }
    expect(execProc).not.toHaveBeenCalled();
  });

  it("update passes on the proc's refusal of an item in another project", async () => {
    execProc.mockRejectedValue(new AppError("VALIDATION", "That item is not in this project"));
    const fd = new FormData();
    fd.set("dailyActivityId", "10");
    fd.set("rowVer", "88");
    fd.set("projectId", "3");
    fd.set("keyDeliverableId", "999");
    expect(await updateDailyActivityAction(fd)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
  });

  it("create surfaces the proc's FORBIDDEN_ROW when the project level is too low", async () => {
    execProc.mockRejectedValue(
      new AppError("FORBIDDEN_ROW", "Your access to this project does not allow this"),
    );
    const fd = new FormData();
    fd.set("projectId", "3");
    const result = await createDailyActivityAction(fd);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("FORBIDDEN_ROW");
    expect(execProc).toHaveBeenCalledOnce();
  });

  it("create is allowed for a Contributor (daily-activities is in CONTRIBUTOR_WRITE_MODULES per PLAN.md)", async () => {
    execProc.mockResolvedValue([dbRow()]);
    session = { userId: 8, username: "contrib", role: "User" };
    const fd = new FormData();
    fd.set("projectId", "3");
    const result = await createDailyActivityAction(fd);
    // Contributor has write access to daily-activities — NOT forbidden.
    expect(result.ok).toBe(true);
  });

  it("update maps a rowversion mismatch to CONFLICT", async () => {
    execProc.mockRejectedValue(new AppError("CONFLICT", "DailyActivity was modified"));
    const fd = new FormData();
    fd.set("projectId", "3");
    fd.set("dailyActivityId", "10");
    fd.set("rowVer", "87");
    const result = await updateDailyActivityAction(fd);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFLICT");
  });

  it("setProject forwards project move to usp_DailyActivity_SetProject", async () => {
    execProc.mockResolvedValue([dbRow({ ProjectId: 4 })]);
    const result = await setDailyActivityProjectAction({
      dailyActivityId: 10,
      rowVer: 88,
      projectId: 4,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.ProjectId).toBe(4);
    const [proc, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(proc).toBe("usp_DailyActivity_SetProject");
    expect(params).toMatchObject({
      DailyActivityId: 10,
      RowVer: 88,
      ProjectId: 4,
      ActorUserId: 7,
    });
  });

  it("setProject surfaces QUOTA_EXCEEDED when unlinking exceeds an uploader's project-less quota", async () => {
    execProc.mockRejectedValue(
      new AppError(
        "QUOTA_EXCEEDED",
        "The uploader's project-less quota has no room for this activity's attachments",
      ),
    );
    const result = await setDailyActivityProjectAction({
      dailyActivityId: 10,
      rowVer: 88,
      projectId: null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("QUOTA_EXCEEDED");
    const [proc, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(proc).toBe("usp_DailyActivity_SetProject");
    expect(params.ProjectId).toBeNull();
    expect(params.QuotaBytes).toBeGreaterThan(0);
  });

  it("delete succeeds and does not call revalidatePath (dynamic route)", async () => {
    execProc.mockResolvedValue([]);
    const result = await deleteDailyActivityAction({ dailyActivityId: 10, rowVer: 88 });
    expect(result.ok).toBe(true);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(execProc).toHaveBeenCalledWith("usp_DailyActivity_Delete", {
      DailyActivityId: 10,
      RowVer: 88,
      ActorUserId: 7,
    });
  });
});
