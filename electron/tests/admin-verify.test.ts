import { describe, expect, it, vi } from "vitest";
import { createBackoffTracker, verifyAdminCredentials } from "../admin-verify";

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
      { UserId: 1, PasswordHash: "argon:ok", IsLocked: true, LockedUntilUtc: new Date(Date.now() + 60_000) },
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
