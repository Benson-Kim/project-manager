import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

const storedFilesRoot = vi.fn();
const resolveStoredFile = vi.fn();
const openNoFollow = vi.fn();
vi.mock("@/lib/files/store", () => ({
  storedFilesRoot: () => storedFilesRoot(),
  resolveStoredFile: (...args: unknown[]) => resolveStoredFile(...args),
  openNoFollow: (...args: unknown[]) => openNoFollow(...args),
}));

const uploadsQuotaBytes = vi.fn();
vi.mock("@/lib/env", () => ({
  uploadsQuotaBytes: () => uploadsQuotaBytes(),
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

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  updateTag: vi.fn(),
}));

import { listRecycleBinAction, restoreRecycleBinAction } from "../actions";
import { listRecycleBin, restoreRecycleBinItem } from "../repository/recycle-bin";

describe("recycle-bin repository and actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    storedFilesRoot.mockReset();
    resolveStoredFile.mockReset();
    openNoFollow.mockReset();
    uploadsQuotaBytes.mockReset();
    revalidatePath.mockClear();
    uploadsQuotaBytes.mockReturnValue(2_147_483_648);
  });

  it("listRecycleBin skips disk checks when no deleted attachment has a StoragePath", async () => {
    execProc.mockResolvedValue([
      {
        EntityName: "app.RiskIssue",
        EntityId: 11,
        DisplayName: "Missed vendor milestone",
        ParentDeleted: 0,
        ParentLabel: null,
        DeletedAtUtc: new Date("2026-12-01T08:00:00Z"),
        DeletedBy: 7,
        DeletedByName: "Dana Roy",
        CollisionKind: null,
        CollisionDetail: null,
        StoragePath: null,
        SizeBytes: null,
        TotalCount: 1,
      },
    ]);
    const items = await listRecycleBin(5, 7);
    expect(execProc).toHaveBeenCalledWith("usp_RecycleBin_List", {
      ProjectId: 5,
      ActorUserId: 7,
      EntityName: null,
      Search: null,
      Page: 1,
      PageSize: 50,
    });
    expect(storedFilesRoot).not.toHaveBeenCalled();
    expect(items[0]).toMatchObject({
      EntityName: "app.RiskIssue",
      EntityId: 11,
      DisplayName: "Missed vendor milestone",
      ParentDeleted: false,
      BlobMissing: false,
      TotalCount: 1,
    });
  });

  it("checks disk existence via storedFilesRoot + resolveStoredFile + openNoFollow for FileAttachments", async () => {
    const closePresent = vi.fn().mockResolvedValue(undefined);
    storedFilesRoot.mockReturnValue("/var/uploads");
    resolveStoredFile.mockImplementation((root: string, p: string) => `${root}/${p}`);
    openNoFollow
      .mockResolvedValueOnce({ handle: { close: closePresent }, size: 1200 })
      .mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));

    execProc.mockResolvedValue([
      {
        EntityName: "app.FileAttachment",
        EntityId: 101,
        DisplayName: "spec.pdf",
        ParentDeleted: 1,
        ParentLabel: "Daily activity #8",
        StoragePath: "ab/cd/abcd",
        SizeBytes: 1200,
      },
      {
        EntityName: "app.FileAttachment",
        EntityId: 102,
        DisplayName: "lost.pdf",
        ParentDeleted: 0,
        ParentLabel: "Daily activity #8",
        StoragePath: "ef/01/ef01",
        SizeBytes: 900,
      },
    ]);

    const items = await listRecycleBin(5, 7);
    expect(storedFilesRoot).toHaveBeenCalledOnce();
    expect(resolveStoredFile).toHaveBeenCalledWith("/var/uploads", "ab/cd/abcd");
    expect(resolveStoredFile).toHaveBeenCalledWith("/var/uploads", "ef/01/ef01");
    expect(closePresent).toHaveBeenCalledOnce();
    expect(items[0]).toMatchObject({
      EntityId: 101,
      ParentDeleted: true,
      BlobMissing: false,
    });
    expect(items[1]).toMatchObject({
      EntityId: 102,
      ParentDeleted: false,
      BlobMissing: true,
    });
  });

  it("restoreRecycleBinItem forwards QuotaBytes and collisionPolicy to usp_RecycleBin_Restore", async () => {
    execProc.mockResolvedValue([
      { EntityName: "app.Objective", EntityId: 14, DisplayName: "Goal (Restored)" },
    ]);
    const restored = await restoreRecycleBinItem(
      { projectId: 5, entityName: "app.Objective", entityId: 14, collisionPolicy: "rename" },
      7,
    );
    expect(execProc).toHaveBeenCalledWith("usp_RecycleBin_Restore", {
      ProjectId: 5,
      EntityName: "app.Objective",
      EntityId: 14,
      ActorUserId: 7,
      CollisionPolicy: "rename",
      QuotaBytes: 2_147_483_648,
    });
    expect(restored).toEqual({
      EntityName: "app.Objective",
      EntityId: 14,
      DisplayName: "Goal (Restored)",
    });
  });

  it("actions require session and revalidate project page on restore", async () => {
    execProc.mockResolvedValue([]);
    const listRes = await listRecycleBinAction({ projectId: 5 });
    expect(listRes.ok).toBe(true);

    const restoreRes = await restoreRecycleBinAction({
      projectId: 5,
      entityName: "app.Objective",
      entityId: 14,
    });
    expect(restoreRes.ok).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/projects/5");

    session = null;
    const unauth = await restoreRecycleBinAction({
      projectId: 5,
      entityName: "app.Objective",
      entityId: 14,
    });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.error.code).toBe("UNAUTHENTICATED");
  });
});
