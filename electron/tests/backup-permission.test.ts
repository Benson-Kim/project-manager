import { describe, expect, it } from "vitest";
import { canVerifyBackups } from "../backup-permission";
import type { DbTarget, sql } from "../db";

const target: DbTarget = {
  host: "127.0.0.1",
  port: 1433,
  user: "pm_app",
  password: "x",
  database: "ProjectManager",
};

/** The smallest shape canVerifyBackups uses, so no SQL Server is needed. */
function pool(answer: unknown, opts: { throws?: boolean } = {}) {
  const queries: string[] = [];
  let closed = false;
  const fake = {
    queries,
    wasClosed: () => closed,
    request() {
      return {
        async query(text: string) {
          queries.push(text);
          if (opts.throws) throw new Error("permission denied");
          return { recordset: answer === undefined ? [] : [{ granted: answer }] };
        },
      };
    },
    async close() {
      closed = true;
    },
  };
  return fake as unknown as sql.ConnectionPool & {
    queries: string[];
    wasClosed: () => boolean;
  };
}

describe("canVerifyBackups", () => {
  it("is true when the login holds the permission a verify needs", async () => {
    const p = pool(1);
    expect(await canVerifyBackups(target, { open: async () => p })).toBe(true);
    expect(p.queries[0]).toContain("CREATE ANY DATABASE");
  });

  it("is false when the login does not hold it", async () => {
    expect(await canVerifyBackups(target, { open: async () => pool(0) })).toBe(false);
  });

  it("asks only a read-only question: no backup, no restore, no DDL", async () => {
    const p = pool(1);
    await canVerifyBackups(target, { open: async () => p });
    const asked = p.queries.join(" ");
    for (const forbidden of ["BACKUP", "RESTORE", "GRANT", "CREATE DATABASE", "ALTER"]) {
      expect(asked).not.toContain(forbidden);
    }
  });

  it("is null, not false, when the engine cannot be reached", async () => {
    const open = async () => {
      throw new Error("connection refused");
    };
    // false would offer the user a repair for a fault no repair can fix.
    expect(await canVerifyBackups(target, { open })).toBeNull();
  });

  it("is null when the query itself fails", async () => {
    expect(
      await canVerifyBackups(target, { open: async () => pool(1, { throws: true }) }),
    ).toBeNull();
  });

  it("is null when the engine answers with no row", async () => {
    expect(await canVerifyBackups(target, { open: async () => pool(undefined) })).toBeNull();
  });

  it("closes the pool whatever the answer", async () => {
    const ok = pool(1);
    await canVerifyBackups(target, { open: async () => ok });
    expect(ok.wasClosed()).toBe(true);
    const bad = pool(1, { throws: true });
    await canVerifyBackups(target, { open: async () => bad });
    expect(bad.wasClosed()).toBe(true);
  });
});
