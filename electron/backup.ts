import { randomBytes } from "crypto";
import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";
import { messages } from "../src/lib/messages";
import { isNetworkPath } from "./backup-folder";
import { connect, quoteName, sql, type DbTarget } from "./db";
import type { Logger } from "./log";
import { mirrorUploads } from "./uploads-mirror";

/**
 * Native SQL Server backups for the desktop edition.
 *
 * Flow: BACKUP DATABASE into `backupDir` (%ProgramData%\Modulus\Backups,
 * which the provisioning script makes writable for the SQL Server service —
 * the service cannot write into a user's Documents/OneDrive), verify it, then
 * copy it to the user's chosen copy folder (OneDrive / mapped network drive / USB) so
 * a dead disk or stolen laptop doesn't take the backups with it.
 *
 * Express edition does not support WITH COMPRESSION; a project-management
 * database is small, so plain backups are fine.
 */
export type BackupKind = "daily" | "manual" | "pre-upgrade" | "pre-restore";

export interface BackupOptions {
  target: DbTarget;
  backupDir: string;
  copyDir?: string;
  /** Attachments (ADR-0026 §9): mirrored into <copyDir>\Uploads after the database copy. */
  uploadsDir?: string;
  log: Logger;
  keepLocal?: number;
  keepCopies?: number;
}

export interface BackupResult {
  file: string;
  copy?: string;
  copyError?: string;
  /** Attachment files newly copied to <copyDir>\Uploads. */
  uploadsCopied?: number;
  bytes: number;
}

const BAK = /\.bak$/i;
const STALE_TEMP_MS = 60 * 60_000;
const STALE_TEMP_RE = /\.(?:partial|tmp)$/i;

async function assertNotSymlink(target: string): Promise<void> {
  try {
    const stat = await fs.lstat(target);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link at ${target}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
}

async function assertNoSymlinkAncestors(dir: string): Promise<void> {
  let cur = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    await assertNotSymlink(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

async function assertRegularNonSymlinkFile(file: string): Promise<void> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing symbolic link or non-regular file at ${file}`);
  }
}

async function cleanStaleTempFiles(dir: string, log: Logger): Promise<void> {
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - STALE_TEMP_MS;
  for (const name of entries) {
    if (!STALE_TEMP_RE.test(name)) continue;
    const candidate = path.join(dir, name);
    try {
      const st = await fs.lstat(candidate);
      if (st.isSymbolicLink() || !st.isFile() || st.mtimeMs > cutoff) continue;
      await fs.unlink(candidate);
    } catch (err) {
      log.warn(`[backup] could not prune stale temp file ${candidate}: ${String(err)}`);
    }
  }
}

async function withBackupAppLock<T>(pool: sql.ConnectionPool, fn: () => Promise<T>): Promise<T> {
  const req = pool.request() as sql.Request & { query?: sql.Request["query"] };
  let locked = false;
  if (typeof req.query === "function") {
    const res = await req
      .input("resource", sql.NVarChar, "modulus-backup-op")
      .query<{ lockResult: number }>(
        "DECLARE @r INT; EXEC @r = sp_getapplock @Resource = @resource, @LockMode = N'Exclusive', @LockOwner = N'Session', @LockTimeout = 0; SELECT @r AS lockResult;",
      );
    const lockCode = res.recordset?.[0]?.lockResult ?? -1;
    if (lockCode < 0) {
      throw new Error("Another backup or restore operation is already in progress.");
    }
    locked = true;
  }
  try {
    return await fn();
  } finally {
    if (locked) {
      const rel = pool.request() as sql.Request & { query?: sql.Request["query"] };
      if (typeof rel.query === "function") {
        await rel
          .input("resource", sql.NVarChar, "modulus-backup-op")
          .query("EXEC sp_releaseapplock @Resource = @resource, @LockOwner = N'Session';")
          .catch(() => undefined);
      }
    }
  }
}

function isInsideBaseDir(targetPath: string, baseDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath).toLowerCase();
  const resolvedBase = path
    .resolve(baseDir)
    .replace(/[\\/]+$/, "")
    .toLowerCase();
  return (
    resolvedTarget === resolvedBase ||
    resolvedTarget.startsWith(`${resolvedBase}\\`) ||
    resolvedTarget.startsWith(`${resolvedBase}/`)
  );
}

const OPEN_RDONLY_NOFOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

async function copyFileExclusive(
  source: string,
  tempPath: string,
  finalPath?: string,
): Promise<void> {
  const srcLink = await fs.lstat(source);
  if (srcLink.isSymbolicLink() || !srcLink.isFile()) {
    throw new Error(`Refusing symbolic link or non-regular source at ${source}`);
  }
  if (finalPath) await assertNotSymlink(finalPath);
  const srcHandle = await fs.open(source, OPEN_RDONLY_NOFOLLOW);
  let dstHandle: fs.FileHandle | null = null;
  try {
    const opened = await srcHandle.stat();
    if (!opened.isFile() || opened.dev !== srcLink.dev || opened.ino !== srcLink.ino) {
      throw new Error(`Refusing swapped or non-regular source at ${source}`);
    }
    dstHandle = await fs.open(tempPath, "wx");
    const buffer = Buffer.allocUnsafe(65536);
    let offset = 0;
    while (true) {
      const { bytesRead } = await srcHandle.read(buffer, 0, buffer.length, offset);
      if (bytesRead === 0) break;
      // A write may take fewer bytes than it was given, so the rest is written
      // again: a copy that quietly dropped a chunk would still be renamed into
      // place and could prune the last good backup.
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await dstHandle.write(buffer, written, bytesRead - written);
        if (bytesWritten === 0) throw new Error(`Could not finish copying ${source}`);
        written += bytesWritten;
      }
      offset += bytesRead;
    }
  } catch (err) {
    await dstHandle?.close().catch(() => undefined);
    dstHandle = null;
    await fs.unlink(tempPath).catch(() => undefined);
    throw err;
  } finally {
    await dstHandle?.close().catch(() => undefined);
    await srcHandle.close().catch(() => undefined);
  }
  if (finalPath) {
    try {
      await fs.rename(tempPath, finalPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }
  }
}

export function backupFileName(database: string, kind: BackupKind, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const unique = randomBytes(3).toString("hex");
  return `${database}_${stamp}_${unique}_${kind}.bak`;
}

export async function backupDatabase(kind: BackupKind, opts: BackupOptions): Promise<BackupResult> {
  const { target, log } = opts;
  await assertNoSymlinkAncestors(opts.backupDir);
  await fs.mkdir(opts.backupDir, { recursive: true });
  await cleanStaleTempFiles(opts.backupDir, log);
  const file = path.join(opts.backupDir, backupFileName(target.database, kind));
  await assertNotSymlink(file);

  const pool = await connect(target, "master", 1);
  try {
    return await withBackupAppLock(pool, async () => {
      try {
        log.info(`[backup] ${kind} -> ${file}`);
        await pool
          .request()
          .input("file", sql.NVarChar, file)
          .input("name", sql.NVarChar, `Modulus ${kind} backup`)
          .batch(
            `BACKUP DATABASE ${quoteName(target.database)} TO DISK = @file ` +
              `WITH INIT, FORMAT, CHECKSUM, NAME = @name`,
          );
        try {
          await pool
            .request()
            .input("file", sql.NVarChar, file)
            .batch("RESTORE VERIFYONLY FROM DISK = @file WITH CHECKSUM");
        } catch (verifyErr) {
          // Pre-#71 standard users may lack CREATE ANY DATABASE needed for RESTORE VERIFYONLY.
          // Do not block pre-upgrade backups when BACKUP DATABASE ... WITH CHECKSUM already succeeded.
          const errNum = (verifyErr as { number?: number } | null | undefined)?.number;
          if (kind === "pre-upgrade" && errNum === 262) {
            log.warn(
              `[backup] skipping RESTORE VERIFYONLY on ${kind} backup (missing CREATE ANY DATABASE permission; BACKUP CHECKSUM succeeded)`,
            );
          } else {
            throw verifyErr;
          }
        }
      } catch (err) {
        // The file is the only evidence of which half failed, and it is about to go: a backup
        // that wrote nothing and a backup that could not be read back look the same in the log.
        const wrote = await fs.stat(file).then(
          (s) => `${s.size} byte(s)`,
          () => "no file",
        );
        log.error(`[backup] ${kind} failed after writing ${wrote} to ${file}`, err);
        // A partial or unverified file would pass for today's backup (latestBackup) and stop retries.
        await fs.unlink(file).catch(() => undefined);
        throw err;
      }

      const { size } = await fs.stat(file);
      const result: BackupResult = { file, bytes: size };
      await prune(opts.backupDir, target.database, opts.keepLocal ?? 14, log);

      if (opts.copyDir) {
        try {
          await assertNoSymlinkAncestors(opts.copyDir);
          await fs.mkdir(opts.copyDir, { recursive: true });
          await cleanStaleTempFiles(opts.copyDir, log);
          const copy = path.join(opts.copyDir, path.basename(file));
          const tempCopy = `${copy}.${randomBytes(8).toString("hex")}.tmp`;
          await copyFileExclusive(file, tempCopy, copy);
          result.copy = copy;
          await prune(opts.copyDir, target.database, opts.keepCopies ?? 30, log);
          // The attachments sit next to the database copies: the records are useless without them.
          // A folder that cannot be read throws, so the copy is reported failed, not complete.
          if (opts.uploadsDir) {
            await assertNoSymlinkAncestors(opts.uploadsDir);
            const mirrored = await mirrorUploads(
              opts.uploadsDir,
              path.join(opts.copyDir, "Uploads"),
            );
            result.uploadsCopied = mirrored.copied;
            if (mirrored.damaged.length > 0) {
              throw new Error(
                `${mirrored.damaged.length} attachment file(s) are damaged ` +
                  `and were not copied: ${mirrored.damaged.slice(0, 5).join(", ")}` +
                  (mirrored.damaged.length > 5 ? " and more" : ""),
              );
            }
          }
        } catch (err) {
          // The local backup is still good; surface the copy problem to the user.
          result.copyError = err instanceof Error ? err.message : String(err);
          log.warn(`[backup] copy to ${opts.copyDir} failed: ${result.copyError}`);
        }
      }
      log.info(
        `[backup] ok (${(size / 1048576).toFixed(1)} MB)${result.copy ? `, copied to ${result.copy}` : ""}` +
          (result.uploadsCopied ? `, ${result.uploadsCopied} new attachment file(s) copied` : ""),
      );
      return result;
    });
  } finally {
    await pool.close();
  }
}

/** Newest backup of this database in `dir`, or null. */
export async function latestBackup(
  dir: string,
  database: string,
): Promise<{ file: string; time: Date } | null> {
  const files = await listBackups(dir, database);
  return files[0] ?? null;
}

async function listBackups(dir: string, database: string) {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const prefix = `${database}_`.toLowerCase();
  const out: { file: string; time: Date }[] = [];
  for (const n of names) {
    if (!BAK.test(n) || !n.toLowerCase().startsWith(prefix)) continue;
    const file = path.join(dir, n);
    try {
      const stat = await fs.lstat(file);
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      out.push({ file, time: stat.mtime });
    } catch {
      /* deleted meanwhile */
    }
  }
  return out.sort((a, b) => b.time.getTime() - a.time.getTime());
}

async function prune(dir: string, database: string, keep: number, log: Logger) {
  const files = await listBackups(dir, database);
  for (const old of files.slice(keep)) {
    try {
      await fs.unlink(old.file);
      log.info(`[backup] pruned ${old.file}`);
    } catch (err) {
      log.warn(`[backup] could not prune ${old.file}: ${String(err)}`);
    }
  }
}

/**
 * Replace the database with the contents of `bakFile`. The caller must stop
 * the app server first. Works for backups from another PC too: data/log
 * files are relocated onto this instance's paths.
 */
export async function restoreDatabase(
  bakFile: string,
  opts: { target: DbTarget; backupDir: string; log: Logger },
): Promise<void> {
  const { target, log } = opts;
  if (isNetworkPath(bakFile)) {
    throw new Error(messages.desktopBackup.restoreFromNetwork);
  }
  await assertNoSymlinkAncestors(path.dirname(bakFile));
  await assertRegularNonSymlinkFile(bakFile);
  await assertNoSymlinkAncestors(opts.backupDir);
  const stagingDir = path.join(opts.backupDir, "Staging");
  await assertNoSymlinkAncestors(stagingDir);
  await fs.mkdir(stagingDir, { recursive: true });
  await assertNoSymlinkAncestors(stagingDir);
  await cleanStaleTempFiles(stagingDir, log);

  // Stage into the admin/SQL-service-only Staging subdirectory to prevent TOCTOU swaps
  // on external files or shared folders between VERIFYONLY and RESTORE DATABASE.
  const source = path.join(stagingDir, `restore-source_${randomBytes(12).toString("hex")}.bak.tmp`);
  try {
    await copyFileExclusive(bakFile, source);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EACCES" || code === "EPERM") {
      throw new Error(
        "Restoring a backup requires Windows administrator access to the protected backup staging folder.",
      );
    }
    throw err;
  }

  const db = quoteName(target.database);
  const pool = await connect(target, "master", 1); // one connection: SINGLE_USER must be ours
  try {
    await withBackupAppLock(pool, async () => {
      // Require CHECKSUM verification on restore so tampered/damaged backups fail closed.
      await pool
        .request()
        .input("src", sql.NVarChar, source)
        .batch("RESTORE VERIFYONLY FROM DISK = @src WITH CHECKSUM");
      const files = await pool
        .request()
        .input("src", sql.NVarChar, source)
        .query<{ LogicalName: string; Type: string }>("RESTORE FILELISTONLY FROM DISK = @src");

      const current = await pool
        .request()
        .input("db", sql.NVarChar, target.database)
        .query<{ type_desc: string; physical_name: string }>(
          "SELECT type_desc, physical_name FROM sys.master_files WHERE database_id = DB_ID(@db) ORDER BY file_id",
        );
      const currentData = current.recordset
        .filter((f) => f.type_desc === "ROWS")
        .map((f) => f.physical_name);
      const currentLog = current.recordset
        .filter((f) => f.type_desc === "LOG")
        .map((f) => f.physical_name);

      const defaults = await pool
        .request()
        .query<{ dataPath: string | null; logPath: string | null }>(
          "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000)) AS dataPath, " +
            "CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(4000)) AS logPath",
        );
      const defaultDataDir =
        defaults.recordset[0]?.dataPath || (currentData[0] ? path.dirname(currentData[0]) : "");
      const defaultLogDir =
        defaults.recordset[0]?.logPath ||
        (currentLog[0] ? path.dirname(currentLog[0]) : defaultDataDir);
      if (!defaultDataDir || !defaultLogDir) {
        throw new Error("Could not determine SQL Server default data/log directories.");
      }

      const request = pool.request().input("src", sql.NVarChar, source);
      const moves: string[] = [];
      let dataIndex = 0;
      let logIndex = 0;
      files.recordset.forEach((f, i) => {
        const isLog = f.Type === "L";
        const existing = isLog ? currentLog[logIndex] : currentData[dataIndex];
        const suffix = isLog
          ? logIndex === 0
            ? "_log.ldf"
            : `_log${logIndex}.ldf`
          : dataIndex === 0
            ? ".mdf"
            : `_${dataIndex}.ndf`;
        const dir = isLog ? defaultLogDir : defaultDataDir;
        const dest = existing ?? path.join(dir, `${target.database}${suffix}`);
        if (!existing && !isInsideBaseDir(dest, dir)) {
          throw new Error(`Unsafe restore target path outside SQL Server default directory.`);
        }
        if (isLog) logIndex++;
        else dataIndex++;
        request.input(`l${i}`, sql.NVarChar, f.LogicalName).input(`p${i}`, sql.NVarChar, dest);
        moves.push(`MOVE @l${i} TO @p${i}`);
      });

      log.info(`[restore] restoring ${target.database} from ${bakFile}`);
      const exists = currentData.length > 0;
      if (exists) {
        // Only switch to SINGLE_USER when the database is ONLINE; a database left in RESTORING
        // by a previous interrupted restore must be overwritten directly (avoids SQL Error 927).
        await pool
          .request()
          .input("db", sql.NVarChar, target.database)
          .batch(
            `IF DB_ID(@db) IS NOT NULL AND EXISTS (SELECT 1 FROM sys.databases WHERE database_id = DB_ID(@db) AND state_desc = N'ONLINE') ` +
              `ALTER DATABASE ${db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE`,
          );
      }
      try {
        await request.batch(
          `RESTORE DATABASE ${db} FROM DISK = @src WITH REPLACE, RECOVERY, ${moves.join(", ")}`,
        );
      } finally {
        try {
          await pool
            .request()
            .input("db", sql.NVarChar, target.database)
            .batch(
              `IF DB_ID(@db) IS NOT NULL AND EXISTS (SELECT 1 FROM sys.databases WHERE database_id = DB_ID(@db) AND state_desc = N'ONLINE') ` +
                `ALTER DATABASE ${db} SET MULTI_USER`,
            );
        } catch (multiErr) {
          log.warn(
            `[restore] could not return ${target.database} to MULTI_USER: ${String(multiErr)}`,
          );
        }
      }
      log.info("[restore] done");
    });
  } finally {
    await pool.close();
    await fs.unlink(source).catch(() => undefined);
  }
}
