import { beforeEach, describe, expect, it, vi } from "vitest";
import * as adminAccount from "../admin-account";

const { ensureAdminAccount, resetAdminPassword } = adminAccount;

const db = vi.hoisted(() => ({
  queries: [] as string[],
  inputs: {} as Record<string, unknown>,
  activeAdmins: 0,
  neverSignedIn: false,
}));

vi.mock("../db", () => {
  const request = () => {
    const req = {
      input: (name: string, _type: unknown, value: unknown) => {
        db.inputs[name] = value;
        return req;
      },
      query: async (text: string) => {
        db.queries.push(text);
        if (text.includes("COUNT(*)")) {
          return { recordset: [{ n: db.activeAdmins, neverSignedIn: db.neverSignedIn }] };
        }
        return { recordset: [{ outcome: "created" }] };
      },
    };
    return req;
  };
  return {
    sql: { NVarChar: "NVarChar" },
    connect: async () => ({ request, close: async () => undefined }),
  };
});

const argon2 = { argon2id: 2, hash: async () => "$argon2id$v=19$fake" };
const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
const target = {
  host: "127.0.0.1",
  port: 1433,
  user: "pm",
  password: "x",
  database: "ProjectManager",
};

beforeEach(() => {
  db.queries.length = 0;
  db.inputs = {};
  db.neverSignedIn = false;
});

describe("ensureAdminAccount", () => {
  it("creates the administrator and hands it the migrated to-dos and alerts", async () => {
    db.activeAdmins = 0;
    const made = await ensureAdminAccount(target, argon2, log as never);
    expect(made?.replaced).toBe(false);
    expect(made?.password).toMatch(/^\w{4}-\w{4}-\w{4}-\w{4}$/);
    const save = db.queries.find((q) => q.includes("BEGIN TRAN")) ?? "";
    expect(save).toMatch(/UPDATE app\.TodoItem SET CreatedBy = @adminId WHERE CreatedBy = 0;/);
    expect(save).toMatch(/UPDATE app\.TodoAlert SET CreatedBy = @adminId WHERE CreatedBy = 0;/);
    expect(save).toContain("LastFailedLoginUtc = NULL");
    expect(db.inputs.action).toBe("BootstrapAdmin");
    expect(save.indexOf("UPDATE app.TodoItem")).toBeLessThan(save.indexOf("COMMIT"));
  });

  it("leaves everything alone when an administrator exists", async () => {
    db.activeAdmins = 1;
    expect(await ensureAdminAccount(target, argon2, log as never)).toBeNull();
    expect(db.queries.some((q) => q.includes("TodoItem"))).toBe(false);
  });
});

describe("a first password nobody kept", () => {
  it("is replaced at the next start while nobody has signed in", async () => {
    db.activeAdmins = 1;
    db.neverSignedIn = true;
    const made = await ensureAdminAccount(target, argon2, log as never);
    expect(made?.replaced).toBe(true);
    expect(made?.password).toMatch(/^\w{4}-\w{4}-\w{4}-\w{4}$/);
  });
});

describe("resetAdminPassword", () => {
  it("records the reset under its own name, so start-up never hands out a password after it", async () => {
    await resetAdminPassword(target, argon2, log as never);
    expect(db.inputs.action).toBe("ResetAdminPassword");
    expect(db.queries.join()).toContain("usp_CalendarFeed_RevokeAllForUser");
    db.activeAdmins = 1;
    await ensureAdminAccount(target, argon2, log as never);
    expect(db.queries.at(-1)).toContain("N'ResetAdminPassword'");
  });
});
