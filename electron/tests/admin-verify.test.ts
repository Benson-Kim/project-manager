import { describe, expect, it, vi } from "vitest";

const { connectMock } = vi.hoisted(() => ({
  connectMock: vi.fn(),
}));

vi.mock("../db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db")>()),
  connect: connectMock,
}));

import {
  createBackoffTracker,
  recordDesktopRestoreAudit,
  verifyAdminCredentials,
  verifyAdminCredentialsWithUser,
} from "../admin-verify";

const target = {
  host: "127.0.0.1",
  port: 14330,
  database: "ProjectManager",
  user: "pm_app",
  password: "secret",
};

describe("verifyAdminCredentials", () => {
  it("accepts a valid active Admin username or email and records outcomes", async () => {
    const verify = vi.fn(
      async (hash: string, pwd: string) => hash === "argon:ok" && pwd === "right",
    );
    const findAdmins = vi.fn(async (_t, id: string) =>
      id.toLowerCase() === "admin" || id.toLowerCase() === "admin@example.com"
        ? [{ UserId: 1, PasswordHash: "argon:ok" }]
        : [],
    );
    const recordAttempt = vi.fn(async () => undefined);
    const recordUnknownAttempt = vi.fn(async () => undefined);

    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "right", {
        findAdmins,
        recordAttempt,
        recordUnknownAttempt,
      }),
    ).resolves.toBe(true);
    expect(recordAttempt).toHaveBeenLastCalledWith(target, 1, true);

    await expect(
      verifyAdminCredentials(target, { verify }, "admin@example.com", "right", {
        findAdmins,
        recordAttempt,
        recordUnknownAttempt,
      }),
    ).resolves.toBe(true);

    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "wrong", {
        findAdmins,
        recordAttempt,
        recordUnknownAttempt,
      }),
    ).resolves.toBe(false);
    expect(recordAttempt).toHaveBeenLastCalledWith(target, 1, false);

    await expect(
      verifyAdminCredentials(target, { verify }, "user", "right", {
        findAdmins,
        recordAttempt,
        recordUnknownAttempt,
      }),
    ).resolves.toBe(false);
    expect(recordUnknownAttempt).toHaveBeenCalledWith(target, "user");
  });

  it("refuses locked Admin accounts with dummy timing and audits lock", async () => {
    const verify = vi.fn(async () => true);
    const findAdmins = vi.fn(async () => [
      {
        UserId: 1,
        PasswordHash: "argon:ok",
        IsLocked: true,
        LockedUntilUtc: new Date(Date.now() + 60_000),
      },
    ]);
    const recordAttempt = vi.fn(async () => undefined);
    const recordLockedAttempt = vi.fn(async () => undefined);

    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "right", {
        findAdmins,
        recordAttempt,
        recordLockedAttempt,
      }),
    ).resolves.toBe(false);
    expect(verify).toHaveBeenCalledOnce();
    expect(verify).not.toHaveBeenCalledWith("argon:ok", "right");
    expect(recordAttempt).not.toHaveBeenCalled();
    expect(recordLockedAttempt).toHaveBeenCalledWith(target, 1);
  });

  it("fails closed on empty credentials or database errors", async () => {
    const verify = vi.fn(async () => true);
    const findAdmins = vi.fn(async () => {
      throw new Error("DB down");
    });

    await expect(
      verifyAdminCredentials(target, { verify }, "", "right", { findAdmins }),
    ).resolves.toBe(false);
    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "", { findAdmins }),
    ).resolves.toBe(false);
    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "right", { findAdmins }),
    ).resolves.toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it("fails closed on ambiguous shared-email lookups instead of falling through across admins", async () => {
    const verify = vi.fn(async () => true);
    const findAdmins = vi.fn(async () => [
      {
        UserId: 1,
        PasswordHash: "argon:a",
        IsLocked: true,
        LockedUntilUtc: new Date(Date.now() + 60_000),
      },
      { UserId: 2, PasswordHash: "argon:b" },
    ]);
    const recordAttempt = vi.fn(async () => undefined);
    const recordLockedAttempt = vi.fn(async () => undefined);
    const recordUnknownAttempt = vi.fn(async () => undefined);

    const res = await verifyAdminCredentialsWithUser(
      target,
      { verify },
      "shared@example.com",
      "right",
      {
        findAdmins,
        recordAttempt,
        recordLockedAttempt,
        recordUnknownAttempt,
      },
    );
    expect(res).toEqual({ ok: false });
    expect(verify).toHaveBeenCalledOnce();
    expect(verify).not.toHaveBeenCalledWith("argon:a", "right");
    expect(verify).not.toHaveBeenCalledWith("argon:b", "right");
    expect(recordAttempt).not.toHaveBeenCalled();
    expect(recordLockedAttempt).not.toHaveBeenCalled();
    expect(recordUnknownAttempt).toHaveBeenCalledWith(target, "shared@example.com");
  });

  it("returns the verified userId on success and binds @ActorUserId in recordDesktopRestoreAudit", async () => {
    const verify = vi.fn(
      async (hash: string, pwd: string) => hash === "argon:ok" && pwd === "right",
    );
    const findAdmins = vi.fn(async () => [{ UserId: 42, PasswordHash: "argon:ok" }]);
    const recordAttempt = vi.fn(async () => undefined);

    const res = await verifyAdminCredentialsWithUser(target, { verify }, "admin", "right", {
      findAdmins,
      recordAttempt,
    });
    expect(res).toEqual({ ok: true, userId: 42 });

    const inputs: Array<{ name: string; value: unknown }> = [];
    const execute = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const req = {
      input(name: string, _type: unknown, value: unknown) {
        inputs.push({ name, value });
        return req;
      },
      execute,
    };
    connectMock.mockResolvedValue({ request: () => req, close });

    await recordDesktopRestoreAudit(target, "succeeded", undefined, res.userId);
    expect(inputs).toContainEqual({ name: "ActorUserId", value: 42 });
    expect(execute).toHaveBeenCalledWith("dbo.usp_Audit_Insert");
    expect(close).toHaveBeenCalledOnce();

    inputs.length = 0;
    await recordDesktopRestoreAudit(target, "failed", "disk error");
    expect(inputs).toContainEqual({ name: "ActorUserId", value: null });
  });
});

describe("createBackoffTracker", () => {
  it("backs off exponentially after failures and resets on success", () => {
    let clock = 1_000;
    const tracker = createBackoffTracker({ baseMs: 2_000, maxMs: 16_000, now: () => clock });
    expect(tracker.canAttempt()).toEqual({ allowed: true, waitMs: 0 });

    tracker.recordFailure();
    expect(tracker.canAttempt()).toEqual({ allowed: false, waitMs: 2_000 });
    clock += 2_000;
    expect(tracker.canAttempt()).toEqual({ allowed: true, waitMs: 0 });

    tracker.recordFailure();
    expect(tracker.canAttempt()).toEqual({ allowed: false, waitMs: 4_000 });

    tracker.recordSuccess();
    expect(tracker.canAttempt()).toEqual({ allowed: true, waitMs: 0 });
  });
});
