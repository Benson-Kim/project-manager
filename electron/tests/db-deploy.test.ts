import { describe, expect, it, vi } from "vitest";
import {
  APPLY_DATABASE_FLAG,
  DEPLOY_FAILED,
  DEPLOY_NOT_PROVISIONED,
  DEPLOY_OK,
  runDatabaseDeploy,
  wantsDatabaseDeploy,
  type DeployDeps,
} from "../db-deploy";
import type { ApplyOptions, ApplyResult } from "../db-apply";
import type { MachineConfig } from "../machine-config";
import type { Logger } from "../log";

const config: MachineConfig = {
  schemaVersion: 1,
  sql: {
    host: "127.0.0.1",
    port: 1433,
    user: "pm_app",
    password: "x",
    database: "ProjectManager",
    instanceName: "PROJECTMGR",
  },
  authSecret: "s",
  backupDir: "C:\\ProgramData\\Modulus\\Backups",
};

const nothingApplied: ApplyResult = {
  createdDatabase: false,
  migrationsApplied: [],
  procsApplied: false,
  seedsApplied: [],
};

const silent: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), file: "main.log" };

function deps(over: Partial<DeployDeps> = {}): DeployDeps {
  return {
    appVersion: "1.0.30",
    dbDir: "C:\\app\\resources\\db",
    log: silent,
    readConfig: async () => config,
    waitForEngine: async () => true,
    backup: async () => undefined,
    apply: async () => nothingApplied,
    ...over,
  };
}

describe("wantsDatabaseDeploy", () => {
  it("recognises the flag and nothing else", () => {
    expect(wantsDatabaseDeploy(["Modulus.exe", APPLY_DATABASE_FLAG])).toBe(true);
    expect(wantsDatabaseDeploy(["Modulus.exe"])).toBe(false);
    expect(wantsDatabaseDeploy(["Modulus.exe", "--apply-database-later"])).toBe(false);
  });
});

describe("runDatabaseDeploy (the deploy step — ADR-0082)", () => {
  it("applies migrations and stamps the database with this build", async () => {
    const seen: ApplyOptions[] = [];
    const code = await runDatabaseDeploy(
      deps({
        apply: async (opts) => {
          seen.push(opts);
          return { ...nothingApplied, migrationsApplied: ["107_x.sql"], procsApplied: true };
        },
      }),
    );
    expect(code).toBe(DEPLOY_OK);
    expect(seen).toHaveLength(1);
    expect(seen[0].stamp).toBe("schema@1.0.30");
    expect(seen[0].target).toBe(config.sql);
    expect(seen[0].dbDir).toBe("C:\\app\\resources\\db");
  });

  it("backs up before the first migration, and only then", async () => {
    const order: string[] = [];
    const code = await runDatabaseDeploy(
      deps({
        backup: async () => {
          order.push("backup");
        },
        apply: async (opts) => {
          await opts.backupBeforeMigrations?.();
          order.push("migrate");
          return { ...nothingApplied, migrationsApplied: ["107_x.sql"] };
        },
      }),
    );
    expect(code).toBe(DEPLOY_OK);
    expect(order).toEqual(["backup", "migrate"]);
  });

  it("takes no backup when nothing is pending", async () => {
    const backup = vi.fn(async () => undefined);
    expect(await runDatabaseDeploy(deps({ backup }))).toBe(DEPLOY_OK);
    expect(backup).not.toHaveBeenCalled();
  });

  it("fails without applying anything when the backup fails", async () => {
    const code = await runDatabaseDeploy(
      deps({
        backup: async () => {
          throw new Error("RESTORE VERIFYONLY failed");
        },
        apply: async (opts) => {
          await opts.backupBeforeMigrations?.();
          throw new Error("unreachable: the backup threw first");
        },
      }),
    );
    expect(code).toBe(DEPLOY_FAILED);
  });

  it("reports a failed apply as a failure of this step, not of the app", async () => {
    const code = await runDatabaseDeploy(
      deps({
        apply: async () => {
          throw new Error("Database script 107_x.sql failed");
        },
      }),
    );
    expect(code).toBe(DEPLOY_FAILED);
  });

  it("does nothing on a PC that has no database configuration yet", async () => {
    const apply = vi.fn(async () => nothingApplied);
    const code = await runDatabaseDeploy(
      deps({
        readConfig: async () => {
          throw new Error("Database configuration not found (machine.json).");
        },
        apply,
      }),
    );
    expect(code).toBe(DEPLOY_NOT_PROVISIONED);
    expect(apply).not.toHaveBeenCalled();
  });

  it("fails when the machine is provisioned but the engine never answers", async () => {
    const apply = vi.fn(async () => nothingApplied);
    const startService = vi.fn(async () => false);
    const code = await runDatabaseDeploy(
      deps({ startService, waitForEngine: async () => false, apply }),
    );
    expect(startService).toHaveBeenCalledWith(config.sql.instanceName);
    expect(code).toBe(DEPLOY_FAILED);
    expect(apply).not.toHaveBeenCalled();
  });

  it("checks the packaged resources before running any script", async () => {
    const verifyIntegrity = vi.fn();
    await runDatabaseDeploy(
      deps({
        verifyIntegrity,
        apply: async (opts) => {
          opts.verifyIntegrity?.();
          return nothingApplied;
        },
      }),
    );
    expect(verifyIntegrity).toHaveBeenCalledTimes(1);
  });
});
