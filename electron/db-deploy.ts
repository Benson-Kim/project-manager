import type { DbTarget } from "./db";
import type { ApplyOptions, ApplyResult } from "./db-apply";
import { schemaStampId } from "./db-schema-state";
import type { Logger } from "./log";
import { errorMessage } from "./describe-error";
import type { MachineConfig } from "./machine-config";

/**
 * The deploy step (ADR-0082). Migrations, stored procedures, seeds and the
 * pre-upgrade backup all run here — never while the app is starting.
 *
 * It is the same executable run again with one flag, because a client PC has
 * no other JavaScript runtime and the apply logic must not exist twice. The
 * installer runs it after every install and update; the app offers to run it
 * when the user consents to a repair.
 *
 * No Electron import, so it is exercised by the unit tests directly.
 */
export const APPLY_DATABASE_FLAG = "--apply-database";

/** Exit codes. The installer tells 2 apart: nothing is wrong with the app yet. */
export const DEPLOY_OK = 0;
export const DEPLOY_FAILED = 1;
export const DEPLOY_NOT_PROVISIONED = 2;

export function wantsDatabaseDeploy(argv: readonly string[]): boolean {
  return argv.includes(APPLY_DATABASE_FLAG);
}

export interface DeployDeps {
  appVersion: string;
  dbDir: string;
  log: Logger;
  /** Machine-wide config written by provision.ps1; absent on an unprovisioned PC. */
  readConfig: () => Promise<MachineConfig>;
  /** Optionally starts the SQL Server service if stopped before waiting for connections. */
  startService?: (instanceName: string) => Promise<boolean>;
  /** The engine is a service that may still be starting after a reboot. */
  waitForEngine: (target: DbTarget) => Promise<boolean>;
  /** Taken once, before the first pending migration on an existing database. */
  backup: (cfg: MachineConfig) => Promise<void>;
  apply: (opts: ApplyOptions) => Promise<ApplyResult>;
  verifyIntegrity?: () => void | Promise<void>;
}

export async function runDatabaseDeploy(deps: DeployDeps): Promise<number> {
  const { log } = deps;
  log.info(`[deploy] database schema for ${deps.appVersion}`);

  let cfg: MachineConfig;
  try {
    cfg = await deps.readConfig();
  } catch (err) {
    // Not a failure of this step: the engine is set up by the installer's
    // elevated branch, and the app offers a Repair when it is missing.
    log.warn(`[deploy] this PC has no database configuration yet: ${errorMessage(err)}`);
    return DEPLOY_NOT_PROVISIONED;
  }

  if (deps.startService) {
    await deps.startService(cfg.sql.instanceName).catch(() => false);
  }

  if (!(await deps.waitForEngine(cfg.sql))) {
    log.warn("[deploy] the database engine did not answer; nothing was applied");
    return DEPLOY_FAILED;
  }

  const started = Date.now();
  try {
    const result = await deps.apply({
      target: cfg.sql,
      dbDir: deps.dbDir,
      log,
      verifyIntegrity: deps.verifyIntegrity,
      stamp: schemaStampId(deps.appVersion),
      backupBeforeMigrations: async () => {
        log.info("[deploy] backing up before the first migration");
        await deps.backup(cfg);
      },
    });
    log.info(
      `[deploy] ok in ${Math.round((Date.now() - started) / 1000)}s: ` +
        `${result.migrationsApplied.length} migration(s), ` +
        `${result.procsApplied ? "procs refreshed" : "procs unchanged"}, ` +
        `${result.seedsApplied.length} seed(s)`,
    );
    return DEPLOY_OK;
  } catch (err) {
    log.error("[deploy] failed; the database may be part-way through this update", err);
    return DEPLOY_FAILED;
  }
}
