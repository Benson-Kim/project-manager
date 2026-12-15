import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  batches: [] as string[],
  queries: [] as string[],
  appliedIds: [] as string[],
  rogueRoutines: [] as Array<{ schema: string; name: string; kind: string }>,
  liveModules: [] as Array<{ schema: string; name: string; definition: string }>,
  options: { trustworthy: false, autoClose: false },
}));

vi.mock("../db", () => ({
  sql: { NVarChar: "NVarChar" },
  quoteName: (name: string) => `[${name}]`,
  connect: async (_target: unknown, dbName: string) => ({
    close: async () => undefined,
    request: () => {
      const inputs: Record<string, unknown> = {};
      const req = {
        input: (name: string, _type: unknown, value: unknown) => {
          inputs[name] = value;
          return req;
        },
        query: async (text: string) => {
          dbMocks.queries.push(text);
          if (dbName === "master") return { recordset: [{ exists: 1 }] };
          if (text.includes("sp_getapplock")) return { recordset: [{ lockResult: 0 }] };
          if (text.includes("is_trustworthy_on")) return { recordset: [dbMocks.options] };
          if (text.includes("FROM app.SchemaMigrations")) {
            return { recordset: dbMocks.appliedIds.map((MigrationId) => ({ MigrationId })) };
          }
          if (text.includes("FROM sys.sql_modules")) {
            return { recordset: dbMocks.liveModules };
          }
          if (text.includes("type IN ('P', 'FN', 'IF', 'TF')")) {
            return { recordset: dbMocks.rogueRoutines };
          }
          return { recordset: [] };
        },
        batch: async (text: string) => {
          dbMocks.batches.push(text);
          return {};
        },
      };
      return req;
    },
  }),
}));

import { applyDatabaseSchema, hashSqlModules, retargetDatabase, splitBatches } from "../db-apply";

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
  dbMocks.batches = [];
  dbMocks.queries = [];
  dbMocks.appliedIds = [];
  dbMocks.rogueRoutines = [];
  dbMocks.liveModules = [];
  dbMocks.options = { trustworthy: false, autoClose: false };
});

const target = {
  host: "127.0.0.1",
  port: 14330,
  user: "pm_app",
  password: "secret",
  database: "ProjectManager",
};
const log = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe("hashSqlModules (sys.sql_modules integrity)", () => {
  it("produces deterministic hashes independent of row order or schema/name case", () => {
    const a = hashSqlModules([
      {
        schema: "dbo",
        name: "usp_Project_List",
        definition: "CREATE PROC dbo.usp_Project_List AS SELECT 1",
      },
      {
        schema: "internal",
        name: "usp_KeyDeliverable_RollUp",
        definition: "CREATE PROC internal.usp_KeyDeliverable_RollUp AS SELECT 2",
      },
    ]);
    const b = hashSqlModules([
      {
        schema: "INTERNAL",
        name: "USP_KEYDELIVERABLE_ROLLUP",
        definition: "CREATE PROC internal.usp_KeyDeliverable_RollUp AS SELECT 2",
      },
      {
        schema: "DBO",
        name: "USP_PROJECT_LIST",
        definition: "CREATE PROC dbo.usp_Project_List AS SELECT 1",
      },
    ]);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes hash when any procedure body or schema changes", () => {
    const base = hashSqlModules([
      { schema: "dbo", name: "usp_Audit_Insert", definition: "SELECT 1" },
    ]);
    const tamperedDef = hashSqlModules([
      { schema: "dbo", name: "usp_Audit_Insert", definition: "SELECT 2" },
    ]);
    const movedSchema = hashSqlModules([
      { schema: "internal", name: "usp_Audit_Insert", definition: "SELECT 1" },
    ]);
    expect(tamperedDef).not.toBe(base);
    expect(movedSchema).not.toBe(base);
  });
});

function emptyDbDir(): string {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-dbapply-"));
  tempDirs.push(dbDir);
  for (const sub of ["migrations", "procs", "seed"]) fs.mkdirSync(path.join(dbDir, sub));
  return dbDir;
}

describe("applyDatabaseSchema database options", () => {
  it("turns AUTO_CLOSE off so the database is not shut whenever the app is idle", async () => {
    dbMocks.options = { trustworthy: false, autoClose: true };
    await applyDatabaseSchema({ target, dbDir: emptyDbDir(), log: log as never });
    expect(dbMocks.batches).toContain("ALTER DATABASE [ProjectManager] SET AUTO_CLOSE OFF");
    expect(dbMocks.batches.some((b) => b.includes("TRUSTWORTHY"))).toBe(false);
  });

  it("changes nothing when the options are already right", async () => {
    await applyDatabaseSchema({ target, dbDir: emptyDbDir(), log: log as never });
    expect(dbMocks.batches.some((b) => b.startsWith("ALTER DATABASE"))).toBe(false);
  });

  it("still turns an unexpected TRUSTWORTHY ON off", async () => {
    dbMocks.options = { trustworthy: true, autoClose: false };
    await applyDatabaseSchema({ target, dbDir: emptyDbDir(), log: log as never });
    expect(dbMocks.batches).toContain("ALTER DATABASE [ProjectManager] SET TRUSTWORTHY OFF");
  });
});

describe("applyDatabaseSchema restore & schema pruning hardening", () => {
  it("prunes rogue routines in app/auth/audit schemas and unconditionally reapplies procs when forceReapplyProcs is true", async () => {
    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-dbapply-"));
    tempDirs.push(dbDir);
    fs.mkdirSync(path.join(dbDir, "migrations"));
    fs.mkdirSync(path.join(dbDir, "procs", "project"), { recursive: true });
    fs.mkdirSync(path.join(dbDir, "seed"));
    const procSql = "CREATE OR ALTER PROCEDURE dbo.usp_Project_List AS SELECT 1;\nGO\n";
    fs.writeFileSync(path.join(dbDir, "procs", "project", "usp_Project_List.sql"), procSql);

    // Simulate a crafted .bak with matching procs@ and self-attesting modules@ rows in SchemaMigrations.
    const crypto = await import("crypto");
    const h = crypto.createHash("sha256");
    h.update("procs/project/usp_Project_List.sql\0");
    h.update(Buffer.from(procSql));
    h.update("\0");
    const procsKey = `procs@${h.digest("hex").slice(0, 16)}`;

    dbMocks.liveModules = [{ schema: "dbo", name: "usp_Project_List", definition: "TAMPERED" }];
    const modulesKey = `modules@${hashSqlModules(dbMocks.liveModules)}`;
    dbMocks.appliedIds = [procsKey, modulesKey];
    dbMocks.rogueRoutines = [
      { schema: "dbo", name: "usp_Project_List", kind: "P " },
      { schema: "app", name: "usp_Project_List", kind: "P " },
      { schema: "auth", name: "ufn_Backdoor", kind: "FN" },
      { schema: "audit", name: "usp_TamperAudit", kind: "P " },
    ];

    const normalRun = await applyDatabaseSchema({ target, dbDir, log: log as never });
    expect(normalRun.procsApplied).toBe(false);
    expect(dbMocks.batches).toContain("DROP PROCEDURE IF EXISTS [app].[usp_Project_List];");
    expect(dbMocks.batches).toContain("DROP FUNCTION IF EXISTS [auth].[ufn_Backdoor];");
    expect(dbMocks.batches).toContain("DROP PROCEDURE IF EXISTS [audit].[usp_TamperAudit];");
    expect(dbMocks.batches).not.toContain("DROP PROCEDURE IF EXISTS [dbo].[usp_Project_List];");
    expect(
      dbMocks.queries.some((q) =>
        q.includes("SCHEMA_NAME(o.schema_id) IN (N'dbo', N'internal', N'app', N'auth', N'audit')"),
      ),
    ).toBe(true);

    dbMocks.batches = [];
    const forcedRun = await applyDatabaseSchema({
      target,
      dbDir,
      forceReapplyProcs: true,
      log: log as never,
    });
    expect(forcedRun.procsApplied).toBe(true);
    expect(
      dbMocks.batches.some((b) => b.includes("CREATE OR ALTER PROCEDURE dbo.usp_Project_List")),
    ).toBe(true);
  });
});

describe("db-apply helpers", () => {
  it("splits batches on standalone GO separators", () => {
    expect(splitBatches("SELECT 1;\r\nGO -- done\r\nSELECT 2;\nGO\n")).toEqual([
      "SELECT 1;",
      "SELECT 2;",
    ]);
  });

  it("retargets ProjectManager only when dbName differs", () => {
    expect(retargetDatabase("USE ProjectManager;\nGO", "ModulusBeta")).toBe(
      "USE [ModulusBeta];\nGO",
    );
  });
});
