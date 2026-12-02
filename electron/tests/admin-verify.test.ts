import { describe, expect, it, vi } from "vitest";
import { verifyAdminCredentials } from "../admin-verify";

const target = {
  host: "127.0.0.1",
  port: 14330,
  database: "ProjectManager",
  user: "pm_app",
  password: "secret",
};

describe("verifyAdminCredentials", () => {
  it("accepts a valid active Admin username or email and rejects wrong passwords", async () => {
    const verify = vi.fn(
      async (hash: string, pwd: string) => hash === "argon:ok" && pwd === "right",
    );
    const findAdmins = vi.fn(async (_t, id: string) =>
      id.toLowerCase() === "admin" || id.toLowerCase() === "admin@example.com"
        ? [{ UserId: 1, PasswordHash: "argon:ok" }]
        : [],
    );

    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "right", { findAdmins }),
    ).resolves.toBe(true);
    await expect(
      verifyAdminCredentials(target, { verify }, "admin@example.com", "right", { findAdmins }),
    ).resolves.toBe(true);
    await expect(
      verifyAdminCredentials(target, { verify }, "admin", "wrong", { findAdmins }),
    ).resolves.toBe(false);
    await expect(
      verifyAdminCredentials(target, { verify }, "user", "right", { findAdmins }),
    ).resolves.toBe(false);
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
