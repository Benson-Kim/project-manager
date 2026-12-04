import { randomBytes } from "crypto";
import fs from "fs/promises";
import path from "path";
import { connect, quoteName, sql, type DbTarget } from "./db";
import type { Logger } from "./log";
import { mirrorUploads } from "./uploads-mirror";

/**
 * Native SQL Server backups for the desktop edition.
 *
 * Flow: BACKUP DATABASE into `backupDir` (%ProgramData%\Modulus\Backups,
 * which the provisioning script makes writable for the SQL Server service —
 * the service cannot write into a user's Documents/OneDrive), verify it, then
 * copy it to the user's chosen copy folder (OneDrive / network share / USB) so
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

async function copyFileExclusive(
  source: string,
  tempPath: string,
  finalPath?: string,
): Promise<void> {
  await assertNotSymlink(source);
  if (finalPath) await assertNotSymlink(finalPath);
  const srcHandle = await fs.open(source, "r");
  let dstHandle: fs.FileHandle | null = null;
  try {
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
  return `${database}_${stamp}_${kind}.bak`;
}

export async function backupDatabase(kind: BackupKind, opts: BackupOptions): Promise<BackupResult> {
  const { target, log } = opts;
  await assertNotSymlink(opts.backupDir);
  await fs.mkdir(opts.backupDir, { recursive: true });
  const file = path.join(opts.backupDir, backupFileName(target.database, kind));
  await assertNotSymlink(file);

  const pool = await connect(target, "master", 1);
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
    await pool
      .request()
      .input("file", sql.NVarChar, file)
      .batch("RESTORE VERIFYONLY FROM DISK = @file WITH CHECKSUM");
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
  } finally {
    await pool.close();
  }

  const { size } = await fs.stat(file);
  const result: BackupResult = { file, bytes: size };
  await prune(opts.backupDir, target.database, opts.keepLocal ?? 14, log);

  if (opts.copyDir) {
    try {
      await assertNotSymlink(opts.copyDir);
      await fs.mkdir(opts.copyDir, { recursive: true });
      const copy = path.join(opts.copyDir, path.basename(file));
      const tempCopy = `${copy}.${randomBytes(8).toString("hex")}.tmp`;
      await copyFileExclusive(file, tempCopy, copy);
      result.copy = copy;
      await prune(opts.copyDir, target.database, opts.keepCopies ?? 30, log);
      // The attachments sit next to the database copies: the records are useless without them.
      // A folder that cannot be read throws, so the copy is reported failed, not complete.
      if (opts.uploadsDir) {
        const mirrored = await mirrorUploads(opts.uploadsDir, path.join(opts.copyDir, "Uploads"));
        result.uploadsCopied = mirrored.copied;
        if (mirrored.damaged.length > 0) {
          throw new Error(
            `${mirrored.damaged.length} attachment file(s) in ${opts.uploadsDir} are damaged ` +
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
  await assertNotSymlink(bakFile);
  await assertNotSymlink(opts.backupDir);
  // SQL Server reads the file as its service account: stage it in backupDir.
  let source = bakFile;
  if (
    path.resolve(path.dirname(bakFile)).toLowerCase() !== path.resolve(opts.backupDir).toLowerCase()
  ) {
    source = path.join(opts.backupDir, `restore-source_${randomBytes(12).toString("hex")}.bak.tmp`);
    await copyFileExclusive(bakFile, source);
  }

  const db = quoteName(target.database);
  const pool = await connect(target, "master", 1); // one connection: SINGLE_USER must be ours
  try {
    // Validates checksums when the backup has them (ours always do).
    await pool
      .request()
      .input("src", sql.NVarChar, source)
      .batch("RESTORE VERIFYONLY FROM DISK = @src");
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
    const defaults = await pool
      .request()
      .query<{ dataPath: string; logPath: string }>(
        "SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(4000)) AS dataPath, " +
          "CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(4000)) AS logPath",
      );
    const currentData = current.recordset
      .filter((f) => f.type_desc === "ROWS")
      .map((f) => f.physical_name);
    const currentLog = current.recordset
      .filter((f) => f.type_desc === "LOG")
      .map((f) => f.physical_name);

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
      const dir = isLog ? defaults.recordset[0].logPath : defaults.recordset[0].dataPath;
      const dest = existing ?? path.join(dir, `${target.database}${suffix}`);
      if (isLog) logIndex++;
      else dataIndex++;
      request.input(`l${i}`, sql.NVarChar, f.LogicalName).input(`p${i}`, sql.NVarChar, dest);
      moves.push(`MOVE @l${i} TO @p${i}`);
    });

    log.info(`[restore] restoring ${target.database} from ${bakFile}`);
    const exists = currentData.length > 0;
    if (exists)
      await pool.request().batch(`ALTER DATABASE ${db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE`);
    try {
      await request.batch(
        `RESTORE DATABASE ${db} FROM DISK = @src WITH REPLACE, RECOVERY, ${moves.join(", ")}`,
      );
    } finally {
      await pool
        .request()
        .batch(
          `IF DB_ID(N'${target.database.replace(/'/g, "''")}') IS NOT NULL ALTER DATABASE ${db} SET MULTI_USER`,
        );
    }
    log.info("[restore] done");
  } finally {
    await pool.close();
    if (source !== bakFile) await fs.unlink(source).catch(() => undefined);
  }
}
