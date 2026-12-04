import { describe, expect, it } from "vitest";
import { describeSchemaState, readSchemaState, schemaStampId } from "../db-schema-state";
import type { DbTarget } from "../db";
import type { sql } from "../db";

const target: DbTarget = {
  host: "127.0.0.1",
  port: 1433,
  user: "pm_app",
  password: "x",
  database: "ProjectManager",
};

/** The smallest shape readSchemaState uses, so no SQL Server is needed. */
function pool(rows: Array<{ MigrationId: string }>, opts: { exists?: boolean } = {}) {
  const queries: string[] = [];
  let closed = false;
  const fake = {
    queries,
    wasClosed: () => closed,
    request() {
      return {
        input() {
          return this;
        },
        async query(text: string) {
          queries.push(text);
          if (text.includes("DB_ID(@db)")) {
            return { recordset: [{ exists: opts.exists === false ? 0 : 1 }] };
          }
          return { recordset: rows };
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

describe("readSchemaState (start-up never migrates — ADR-0082)", () => {
  it("is current when this build's stamp is there", async () => {
    const p = pool([{ MigrationId: schemaStampId("1.0.30") }]);
    const state = await readSchemaState(target, "1.0.30", { open: async () => p });
    expect(state).toEqual({ kind: "current" });
  });

  it("is stale when the stamp belongs to another build", async () => {
    const p = pool([{ MigrationId: "schema@1.0.29" }]);
    const state = await readSchemaState(target, "1.0.30", { open: async () => p });
    expect(state).toEqual({ kind: "stale", deployed: "schema@1.0.29" });
    expect(describeSchemaState(state)).toBe("last deployed as schema@1.0.29");
  });

  it("is stale with no stamp at all on a database the deploy step never finished", async () => {
    const p = pool([]);
    const state = await readSchemaState(target, "1.0.30", { open: async () => p });
    expect(state).toEqual({ kind: "stale", deployed: null });
    expect(describeSchemaState(state)).toBe("never deployed");
  });

  it("reads only, and closes what it opened", async () => {
    const p = pool([{ MigrationId: schemaStampId("1.0.30") }]);
    await readSchemaState(target, "1.0.30", { open: async () => p });
    expect(p.queries).toHaveLength(1);
    for (const q of p.queries) {
      expect(q).toMatch(/^\s*IF OBJECT_ID|SELECT/);
      expect(q).not.toMatch(/INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|BACKUP/i);
    }
    expect(p.wasClosed()).toBe(true);
  });

  it("says absent, not unreachable, when the engine answers but the database is gone", async () => {
    const master = pool([], { exists: false });
    const state = await readSchemaState(target, "1.0.30", {
      open: async (_t, database) => {
        if (database === "master") return master;
        throw new Error('Cannot open database "ProjectManager"');
      },
    });
    expect(state).toEqual({ kind: "absent" });
  });

  it("says unreachable when the engine itself cannot be reached", async () => {
    const boom = new Error("Failed to connect to 127.0.0.1:1433");
    const state = await readSchemaState(target, "1.0.30", {
      open: async () => {
        throw boom;
      },
    });
    expect(state).toEqual({ kind: "unreachable", error: boom });
  });

  it("says unreachable when the database is there but refuses the read", async () => {
    const refusing = {
      request: () => ({
        input() {
          return this;
        },
        query: async () => {
          throw new Error("SELECT permission was denied");
        },
      }),
      close: async () => undefined,
    } as unknown as sql.ConnectionPool;
    const state = await readSchemaState(target, "1.0.30", { open: async () => refusing });
    expect(state.kind).toBe("unreachable");
  });
});
