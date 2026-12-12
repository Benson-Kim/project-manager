import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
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

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  updateTag: vi.fn(),
}));

import { getProjectAuditEntryAction, listProjectAuditAction } from "../actions";
import { projectEntityText } from "../model";
import { getProjectAuditEntry, listProjectAuditLog } from "../repository/audit-log";

function projectAuditDbRow(overrides: Record<string, unknown> = {}) {
  return {
    AuditLogId: "99",
    ProjectId: 12,
    ActorUserId: 7,
    ActorName: "Dana Roy",
    ActorUsername: "dana",
    Action: "Update",
    EntityName: "app.RiskIssue",
    EntityId: "44",
    EntityDisplayName: "Vendor delay",
    OccurredAtUtc: new Date("2026-12-01T10:30:00Z"),
    TotalCount: "1",
    ...overrides,
  };
}

describe("project audit log", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
  });

  it("listProjectAuditLog calls usp_Audit_ListForProject and omits IpAddress", async () => {
    execProc.mockResolvedValue([projectAuditDbRow()]);
    const result = await listProjectAuditLog(
      {
        projectId: 12,
        search: "Vendor",
        action: "Update",
        entityName: "app.RiskIssue",
        page: 2,
        pageSize: 25,
      },
      7,
    );
    expect(execProc).toHaveBeenCalledWith("usp_Audit_ListForProject", {
      ProjectId: 12,
      ActorUserId: 7,
      Search: "Vendor",
      Action: "Update",
      EntityName: "app.RiskIssue",
      FromUtc: null,
      ToUtc: null,
      Page: 2,
      PageSize: 25,
    });
    expect(result.totalCount).toBe(1);
    expect(result.rows[0]).toEqual({
      AuditLogId: 99,
      ProjectId: 12,
      ActorUserId: 7,
      ActorName: "Dana Roy",
      ActorUsername: "dana",
      Action: "Update",
      EntityName: "app.RiskIssue",
      EntityId: "44",
      EntityDisplayName: "Vendor delay",
      OccurredAtUtc: new Date("2026-12-01T10:30:00Z"),
    });
    expect(result.rows[0]).not.toHaveProperty("IpAddress");
  });

  it("getProjectAuditEntry calls usp_Audit_GetByIdForProject and preserves BeforeJson/AfterJson", async () => {
    execProc.mockResolvedValue([
      projectAuditDbRow({
        BeforeJson: '{"Status":"Open"}',
        AfterJson: '{"Status":"Closed"}',
      }),
    ]);
    const entry = await getProjectAuditEntry(12, 99, 7);
    expect(execProc).toHaveBeenCalledWith("usp_Audit_GetByIdForProject", {
      ProjectId: 12,
      AuditLogId: 99,
      ActorUserId: 7,
    });
    expect(entry.BeforeJson).toBe('{"Status":"Open"}');
    expect(entry.AfterJson).toBe('{"Status":"Closed"}');
    expect(entry).not.toHaveProperty("IpAddress");
  });

  it("actions validate input and enforce session before calling repo", async () => {
    execProc.mockResolvedValue([projectAuditDbRow()]);
    const listRes = await listProjectAuditAction({ projectId: 12 });
    expect(listRes.ok).toBe(true);

    execProc.mockResolvedValue([
      projectAuditDbRow({ BeforeJson: '{"Title":"A"}', AfterJson: '{"Title":"B"}' }),
    ]);
    const detailRes = await getProjectAuditEntryAction({ projectId: 12, auditLogId: 99 });
    expect(detailRes.ok).toBe(true);

    session = null;
    const unauth = await listProjectAuditAction({ projectId: 12 });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.error.code).toBe("UNAUTHENTICATED");
  });

  it("projectEntityText formats display name cleanly with fallback to #EntityId", () => {
    expect(
      projectEntityText({
        EntityName: "app.RiskIssue",
        EntityId: "44",
        EntityDisplayName: "Vendor delay",
      }),
    ).toBe("Risk issue: Vendor delay");
    expect(
      projectEntityText({
        EntityName: "app.RiskIssue",
        EntityId: "44",
        EntityDisplayName: null,
      }),
    ).toBe("Risk issue #44");
  });
});
