import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { connect, quoteName, sql, type DbTarget } from "./db";
import type { Logger } from "./log";

/**
 * Desktop port of scripts/db-apply.sh, hardened for unattended use on a
 * client PC where nobody can fix a half-applied schema by hand:
 *
 *  - Migrations: applied once (tracked in app.SchemaMigrations), each inside a
 *    transaction so a failure leaves nothing behind. A backup is taken first
 *    whenever an existing database is about to be upgraded.
 *  - Stored procedures (CREATE OR ALTER): re-applied only when the bundled
 *    procs change (content hash recorded as `procs@<hash>`), not every launch.
 *  - Seeds: applied once each (`seed:<file>`), so a future seed can never
 *    overwrite data the client has since edited.
 *  - The admin account is NOT seeded here — see admin-account.ts.
 */
export interface ApplyOptions {
  target: DbTarget;
  dbDir: string;
  log: Logger;
  /** Called once, before the first pending migration on an existing database. */
  backupBeforeMigrations?: () => Promise<void>;
  /** Optional packaged resource-integrity gate checked before running scripts. */
  verifyIntegrity?: () => void | Promise<void>;
  /** Unconditionally re-apply bundled stored procedures (used after backup restores). */
  forceReapplyProcs?: boolean;
  /**
   * Recorded only after everything below has succeeded, so its presence means
   * "this build's schema is fully deployed" and nothing less (ADR-0082).
   * Start-up reads it; it never writes it.
   */
  stamp?: string;
}

export interface ApplyResult {
  createdDatabase: boolean;
  migrationsApplied: string[];
  procsApplied: boolean;
  seedsApplied: string[];
}

const SOURCE_DB_NAME = "ProjectManager";
// SQL Server errors meaning "statement not allowed inside a user transaction".
const NOT_IN_TRANSACTION_ERRORS = new Set([226, 574, 2010]);
// Trigger created cleanly by migration 058_assumption_constraint_validated_sync.sql.
export const ALLOWED_TRIGGERS = new Set(["app.tr_assumptionconstraint_validatedsync"]);

async function withDbApplyLock<T>(pool: sql.ConnectionPool, fn: () => Promise<T>): Promise<T> {
  const res = await pool
    .request()
    .input("resource", sql.NVarChar, "modulus-db-apply")
    .query<{ lockResult: number }>(
      "DECLARE @r INT; EXEC @r = sp_getapplock @Resource = @resource, @LockMode = N'Exclusive', @LockOwner = N'Session', @LockTimeout = 30000; SELECT @r AS lockResult;",
    );
  const code = res.recordset?.[0]?.lockResult ?? -1;
  if (code < 0) {
    throw new Error("Could not acquire database deployment lock.");
  }
  try {
    return await fn();
  } finally {
    await pool
      .request()
      .input("resource", sql.NVarChar, "modulus-db-apply")
      .query("EXEC sp_releaseapplock @Resource = @resource, @LockOwner = N'Session';")
      .catch(() => undefined);
  }
}

/**
 * Database options every deploy puts right. TRUSTWORTHY ON would let a restored
 * .bak escalate. AUTO_CLOSE ON is SQL Server Express's default: the database
 * shuts whenever the pool sits idle and the next request reopens it. That took
 * 28 s on a new PC (2026-12-14) and a password change made then failed.
 */
async function enforceDatabaseOptions(
  pool: sql.ConnectionPool,
  dbName: string,
  log: Logger,
): Promise<void> {
  const r = await pool
    .request()
    .query<{ trustworthy: boolean; autoClose: boolean }>(
      "SELECT is_trustworthy_on AS [trustworthy], is_auto_close_on AS [autoClose] " +
        "FROM sys.databases WHERE database_id = DB_ID()",
    );
  const options = r.recordset[0];
  if (options?.trustworthy) {
    log.warn(`[db-apply] disabling unexpected TRUSTWORTHY ON on ${dbName}`);
    await pool.request().batch(`ALTER DATABASE ${quoteName(dbName)} SET TRUSTWORTHY OFF`);
  }
  if (options?.autoClose) {
    log.info(`[db-apply] turning AUTO_CLOSE off on ${dbName}`);
    await pool.request().batch(`ALTER DATABASE ${quoteName(dbName)} SET AUTO_CLOSE OFF`);
  }
}

async function pruneRogueDatabaseObjects(
  pool: sql.ConnectionPool,
  procFiles: readonly string[],
  log: Logger,
): Promise<void> {
  const expectedProcs = new Set(procFiles.map((f) => path.basename(f, ".sql").toLowerCase()));
  const routines = await pool
    .request()
    .query<{ schema: string; name: string; kind: string }>(
      "SELECT SCHEMA_NAME(schema_id) AS [schema], name, type AS [kind] FROM sys.objects " +
        "WHERE type IN ('P', 'FN', 'IF', 'TF') AND is_ms_shipped = 0 " +
        "AND SCHEMA_NAME(schema_id) IN (N'dbo', N'internal', N'app', N'auth', N'audit')",
    );
  for (const row of routines.recordset) {
    const schemaLower = row.schema.toLowerCase();
    const isExpectedSchema = schemaLower === "dbo" || schemaLower === "internal";
    if (!isExpectedSchema || !expectedProcs.has(row.name.toLowerCase())) {
      const stmt = row.kind.trim() === "P" ? "DROP PROCEDURE IF EXISTS" : "DROP FUNCTION IF EXISTS";
      log.warn(`[db-apply] dropping unexpected routine ${row.schema}.${row.name}`);
      await pool.request().batch(`${stmt} ${quoteName(row.schema)}.${quoteName(row.name)};`);
    }
  }

  const viewsAndSynonyms = await pool
    .request()
    .query<{ schema: string; name: string; kind: string }>(
      "SELECT SCHEMA_NAME(schema_id) AS [schema], name, type AS [kind] FROM sys.objects " +
        "WHERE type IN ('V', 'SN') AND is_ms_shipped = 0 " +
        "AND SCHEMA_NAME(schema_id) IN (N'dbo', N'internal', N'app', N'auth', N'audit')",
    );
  for (const row of viewsAndSynonyms.recordset) {
    const stmt = row.kind.trim() === "V" ? "DROP VIEW" : "DROP SYNONYM";
    log.warn(`[db-apply] dropping unexpected ${row.kind.trim()} ${row.schema}.${row.name}`);
    await pool.request().batch(`${stmt} ${quoteName(row.schema)}.${quoteName(row.name)};`);
  }

  const triggers = await pool
    .request()
    .query<{ schema: string | null; name: string; parentClass: number }>(
      "SELECT CASE WHEN t.parent_class = 0 THEN NULL ELSE OBJECT_SCHEMA_NAME(t.parent_id) END AS [schema], " +
        "t.name, t.parent_class AS [parentClass] " +
        "FROM sys.triggers AS t WHERE t.is_ms_shipped = 0",
    );
  for (const tr of triggers.recordset) {
    if (tr.parentClass === 0) {
      log.warn(`[db-apply] dropping unexpected database DDL trigger ${tr.name}`);
      await pool.request().batch(`DROP TRIGGER ${quoteName(tr.name)} ON DATABASE;`);
      continue;
    }
    const key = `${(tr.schema ?? "dbo").toLowerCase()}.${tr.name.toLowerCase()}`;
    if (!ALLOWED_TRIGGERS.has(key)) {
      log.warn(`[db-apply] dropping unexpected table trigger ${tr.schema}.${tr.name}`);
      await pool
        .request()
        .batch(`DROP TRIGGER ${quoteName(tr.schema ?? "dbo")}.${quoteName(tr.name)};`);
    }
  }
}

export async function applyDatabaseSchema(opts: ApplyOptions): Promise<ApplyResult> {
  await opts.verifyIntegrity?.();
  const { target, log } = opts;
  const result: ApplyResult = {
    createdDatabase: false,
    migrationsApplied: [],
    procsApplied: false,
    seedsApplied: [],
  };

  const master = await connect(target, "master", 1);
  try {
    const r = await master
      .request()
      .input("db", sql.NVarChar, target.database)
      .query<{ exists: number }>(
        "SELECT CASE WHEN DB_ID(@db) IS NULL THEN 0 ELSE 1 END AS [exists]",
      );
    if (r.recordset[0].exists === 0) {
      await master.request().batch(`CREATE DATABASE ${quoteName(target.database)}`);
      result.createdDatabase = true;
      log.info(`[db-apply] created database ${target.database}`);
    }
  } finally {
    await master.close();
  }

  const pool = await connect(target, target.database, 1);
  try {
    await withDbApplyLock(pool, async () => {
      await enforceDatabaseOptions(pool, target.database, log);
      const applied = await readAppliedIds(pool);

      // ---- migrations ------------------------------------------------------
      const migrationFiles = await listSqlFiles(path.join(opts.dbDir, "migrations"));
      const pendingMigrations = migrationFiles.filter((f) => !applied.has(path.basename(f)));
      if (pendingMigrations.length > 0) {
        const isUpgrade = !result.createdDatabase && applied.size > 0;
        if (isUpgrade && opts.backupBeforeMigrations) {
          log.info(
            `[db-apply] ${pendingMigrations.length} pending migration(s) — backing up first`,
          );
          await opts.backupBeforeMigrations();
        }
        for (const file of pendingMigrations) {
          const id = path.basename(file);
          log.info(`[db-apply] migration ${id}`);
          await runScript(pool, await readScript(file, target.database), id, log);
          result.migrationsApplied.push(id);
        }
      }

      // ---- stored procedures ----------------------------------------------
      const procFiles = await listProcFiles(path.join(opts.dbDir, "procs"));
      await pruneRogueDatabaseObjects(pool, procFiles, log);
      const procsKey = `procs@${await hashFiles(procFiles, opts.dbDir)}`;
      const liveModulesHash = await readLiveModulesHash(pool);
      const liveModulesKey = `modules@${liveModulesHash}`;
      if (
        procFiles.length > 0 &&
        (opts.forceReapplyProcs || !applied.has(procsKey) || !applied.has(liveModulesKey))
      ) {
        if (opts.forceReapplyProcs) {
          log.info("[db-apply] forcing re-application of bundled stored procedures");
        } else if (applied.has(procsKey) && !applied.has(liveModulesKey)) {
          log.warn(
            `[db-apply] live sys.sql_modules hash mismatch (${liveModulesKey}) — re-applying procs`,
          );
        }
        log.info(`[db-apply] applying ${procFiles.length} stored procedure file(s) (${procsKey})`);
        const applyProcFile = async (file: string): Promise<unknown> => {
          const content = await readScript(file, target.database);
          for (const batch of splitBatches(content)) {
            try {
              await pool.request().batch(batch);
            } catch (err) {
              return annotate(err, `procs/${path.relative(path.join(opts.dbDir, "procs"), file)}`);
            }
          }
          return null;
        };
        // A function that reads one from a later folder cannot be created on the first pass
        // (cross-link/ reads todo-item/), so the pass repeats while it keeps making progress.
        // CREATE OR ALTER is idempotent; a pass that creates nothing new is a real failure.
        let pending = procFiles;
        for (;;) {
          const failures: Array<{ file: string; error: unknown }> = [];
          for (const file of pending) {
            const error = await applyProcFile(file);
            if (error) failures.push({ file, error });
          }
          if (failures.length === 0) break;
          if (failures.length === pending.length) throw failures[0].error;
          pending = failures.map((f) => f.file);
        }
        await recordId(pool, procsKey);
        const updatedModulesKey = `modules@${await readLiveModulesHash(pool)}`;
        await replaceModulesHash(pool, updatedModulesKey);
        result.procsApplied = true;
      }

      // ---- seeds ------------------------------------------------------------
      const seedFiles = await listSqlFiles(path.join(opts.dbDir, "seed"));
      for (const file of seedFiles) {
        const id = `seed:${path.basename(file)}`;
        if (applied.has(id)) continue;
        log.info(`[db-apply] seed ${path.basename(file)}`);
        const content = substituteSeedVariables(await readScript(file, target.database));
        await runScript(pool, content, id, log);
        result.seedsApplied.push(id);
      }
      await enforceDatabaseOptions(pool, target.database, log);
      // Last, and only on the way out without an error.
      if (opts.stamp) await replaceStamp(pool, opts.stamp);
    });
  } finally {
    await pool.close();
  }

  log.info(
    `[db-apply] done: ${result.migrationsApplied.length} migration(s), ` +
      `${result.procsApplied ? "procs refreshed" : "procs unchanged"}, ` +
      `${result.seedsApplied.length} seed(s)`,
  );
  return result;
}

/**
 * Run one script atomically and record it in app.SchemaMigrations in the same
 * transaction. Statements SQL Server refuses inside a transaction (e.g. CREATE
 * DATABASE) trigger a rollback and a non-transactional re-run; the pre-upgrade
 * backup is the safety net for that rare path.
 */
async function runScript(pool: sql.ConnectionPool, content: string, id: string, log: Logger) {
  const batches = splitBatches(content);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    for (const batch of batches) await new sql.Request(tx).batch(batch);
    await new sql.Request(tx)
      .input("id", sql.NVarChar, id)
      .query("INSERT INTO app.SchemaMigrations (MigrationId) VALUES (@id)");
    await tx.commit();
    return;
  } catch (err) {
    await safeRollback(tx);
    const num = (err as { number?: number }).number;
    if (num === undefined || !NOT_IN_TRANSACTION_ERRORS.has(num)) throw annotate(err, id);
    log.warn(`[db-apply] ${id} cannot run in a transaction (error ${num}); running without one`);
  }
  for (const batch of batches) {
    try {
      await pool.request().batch(batch);
    } catch (err) {
      throw annotate(err, id);
    }
  }
  await recordId(pool, id);
}

async function safeRollback(tx: sql.Transaction) {
  try {
    await tx.rollback();
  } catch {
    /* XACT_ABORT may already have rolled back */
  }
}

function annotate(err: unknown, where: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  const e = new Error(`Database script ${where} failed: ${msg}`);
  (e as Error & { cause?: unknown }).cause = err;
  return e;
}

async function readAppliedIds(pool: sql.ConnectionPool): Promise<Set<string>> {
  const r = await pool
    .request()
    .query<{ MigrationId: string }>(
      "IF OBJECT_ID(N'app.SchemaMigrations', N'U') IS NULL SELECT CAST(NULL AS NVARCHAR(255)) AS MigrationId WHERE 1 = 0 " +
        "ELSE SELECT MigrationId FROM app.SchemaMigrations",
    );
  return new Set(r.recordset.map((row) => row.MigrationId));
}

async function recordId(pool: sql.ConnectionPool, id: string) {
  await pool
    .request()
    .input("id", sql.NVarChar, id)
    .query(
      "IF NOT EXISTS (SELECT 1 FROM app.SchemaMigrations WHERE MigrationId = @id) " +
        "INSERT INTO app.SchemaMigrations (MigrationId) VALUES (@id)",
    );
}

/**
 * Split on sqlcmd `GO` separators (a line containing only GO, optionally with
 * a trailing comment). SQL Server itself does not understand GO.
 */
export function splitBatches(content: string): string[] {
  return content
    .split(/^[ \t]*GO[ \t]*(?:--[^\r\n]*)?$/gim)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
}

/**
 * The scripts are written for a database literally named ProjectManager.
 * Point them at the configured database instead (identical in production;
 * lets the integration test use a throwaway database).
 */
export function retargetDatabase(content: string, dbName: string): string {
  if (dbName === SOURCE_DB_NAME) return content;
  const quoted = quoteName(dbName);
  const literal = dbName.replace(/'/g, "''");
  return content
    .replace(
      /^([ \t]*)USE[ \t]+\[?ProjectManager\]?[ \t]*;?[ \t]*(--[^\r\n]*)?$/gim,
      (_, indent: string, comment?: string) =>
        `${indent}USE ${quoted};${comment ? ` ${comment}` : ""}`,
    )
    .replace(/DB_ID\(N'ProjectManager'\)/g, `DB_ID(N'${literal}')`)
    .replace(/CREATE DATABASE[ \t]+\[?ProjectManager\]?/g, `CREATE DATABASE ${quoted}`);
}

/**
 * sqlcmd scripting variables used by the seeds. The admin seed (027) and the
 * e2e users (028) are always skipped on the desktop: admin-account.ts creates
 * the administrator with a per-install password instead.
 */
export function substituteSeedVariables(content: string): string {
  return content
    .replace(/\$\(SEED_ADMIN_PASSWORD_HASH\)/g, "__SKIP__")
    .replace(/\$\(E2E_SEED\)/g, "0")
    .replace(/\$\(E2E_USER_PASSWORD_HASH\)/g, "__SKIP__");
}

async function assertRegularFile(file: string): Promise<void> {
  const st = await fs.lstat(file);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing symbolic link or non-regular SQL script: ${file}`);
  }
}

async function readScript(file: string, dbName: string): Promise<string> {
  await assertRegularFile(file);
  const raw = await fs.readFile(file, "utf-8");
  return retargetDatabase(raw.replace(/^﻿/, ""), dbName);
}

async function listSqlFiles(dir: string): Promise<string[]> {
  try {
    const dirStat = await fs.lstat(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return [];
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => !e.isSymbolicLink() && e.isFile() && e.name.toLowerCase().endsWith(".sql"))
      .map((e) => e.name)
      .sort()
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

async function listProcFiles(procsDir: string): Promise<string[]> {
  let entries: string[];
  try {
    const rootStat = await fs.lstat(procsDir);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
    entries = (await fs.readdir(procsDir)).sort();
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(procsDir, entry);
    const st = await fs.lstat(full);
    if (!st.isSymbolicLink() && st.isDirectory()) files.push(...(await listSqlFiles(full)));
  }
  // Functions first, as scripts/db-apply.sh does: an inline table-valued function is bound when it
  // is created, so one that reads another must meet it already there, and folder order alone does
  // not put them together. Changing the order changes procsKey once, which only re-applies them.
  const isFunction = (f: string) => path.basename(f).startsWith("ufn_");
  return [...files.filter(isFunction), ...files.filter((f) => !isFunction(f))];
}

async function hashFiles(files: string[], base: string): Promise<string> {
  const h = crypto.createHash("sha256");
  for (const f of files) {
    await assertRegularFile(f);
    h.update(path.relative(base, f).replace(/\\/g, "/"));
    h.update("\0");
    h.update(await fs.readFile(f));
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

export interface SqlModuleRow {
  schema: string;
  name: string;
  definition: string;
}

/** Deterministic hash of live stored routines/functions from sys.sql_modules. */
export function hashSqlModules(rows: readonly SqlModuleRow[]): string {
  const sorted = [...rows].sort((a, b) => {
    const s = a.schema.toLowerCase().localeCompare(b.schema.toLowerCase());
    return s !== 0 ? s : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  const h = crypto.createHash("sha256");
  for (const row of sorted) {
    h.update(row.schema.toLowerCase());
    h.update(".");
    h.update(row.name.toLowerCase());
    h.update("\0");
    h.update(row.definition);
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

async function readLiveModulesHash(pool: sql.ConnectionPool): Promise<string> {
  const r = await pool
    .request()
    .query<SqlModuleRow>(
      "SELECT SCHEMA_NAME(o.schema_id) AS [schema], o.name AS [name], ISNULL(m.definition, N'') AS [definition] " +
        "FROM sys.sql_modules AS m " +
        "INNER JOIN sys.objects AS o ON o.object_id = m.object_id " +
        "WHERE (o.type IN ('P', 'FN', 'IF', 'TF') AND SCHEMA_NAME(o.schema_id) IN (N'dbo', N'internal', N'app', N'auth', N'audit')) " +
        "OR (o.type = 'TR' AND o.is_ms_shipped = 0)",
    );
  return hashSqlModules(r.recordset);
}

/**
 * One `schema@<version>` row at a time: the table says which build deployed
 * this database, rather than growing a row for every version it has ever seen.
 */
async function replaceStamp(pool: sql.ConnectionPool, stamp: string): Promise<void> {
  await pool
    .request()
    .input("id", sql.NVarChar, stamp)
    .query(
      "DELETE FROM app.SchemaMigrations WHERE MigrationId LIKE N'schema@%' AND MigrationId <> @id; " +
        "IF NOT EXISTS (SELECT 1 FROM app.SchemaMigrations WHERE MigrationId = @id) " +
        "INSERT INTO app.SchemaMigrations (MigrationId) VALUES (@id)",
    );
}

async function replaceModulesHash(pool: sql.ConnectionPool, modulesKey: string): Promise<void> {
  await pool
    .request()
    .input("id", sql.NVarChar, modulesKey)
    .query(
      "DELETE FROM app.SchemaMigrations WHERE MigrationId LIKE N'modules@%' AND MigrationId <> @id; " +
        "IF NOT EXISTS (SELECT 1 FROM app.SchemaMigrations WHERE MigrationId = @id) " +
        "INSERT INTO app.SchemaMigrations (MigrationId) VALUES (@id)",
    );
}
