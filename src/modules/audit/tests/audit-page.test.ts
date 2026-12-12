import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

let session: Session = { userId: 1, username: "admin", role: "Admin" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    requireSession: async () => session,
  },
}));

const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  notFound: () => notFound(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/settings/audit",
  useSearchParams: () => new URLSearchParams(),
}));

const listAuditLog = vi.fn();
vi.mock("@/modules/audit/repository/audit-log", () => ({
  listAuditLog: (...args: unknown[]) => listAuditLog(...args),
}));

import AuditLogPage from "@/app/(app)/settings/audit/page";

describe("AuditLogPage filter form", () => {
  beforeEach(() => {
    session = { userId: 1, username: "admin", role: "Admin" };
    notFound.mockClear();
    listAuditLog.mockReset().mockResolvedValue({ rows: [], totalCount: 0 });
  });

  it("renders the entityId filter input and preserves ?entityId=... on submit", async () => {
    const el = await AuditLogPage({
      searchParams: Promise.resolve({
        action: "LoginFailed",
        ip: "192.0.2.1",
        entityId: "42",
        q: "locked",
      }),
    });
    const html = renderToStaticMarkup(el);

    expect(listAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ q: "locked" }),
      1,
      25,
      expect.objectContaining({
        action: "LoginFailed",
        ipAddress: "192.0.2.1",
        entityId: "42",
      }),
    );
    expect(html).toContain('name="entityId"');
    expect(html).toContain('value="42"');
    expect(html).toContain('placeholder="42"');
  });

  it("refuses non-Admin callers with notFound", async () => {
    session = { userId: 2, username: "user", role: "User" };
    await expect(AuditLogPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(listAuditLog).not.toHaveBeenCalled();
  });
});
