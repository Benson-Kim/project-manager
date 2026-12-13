import crypto from "crypto";
import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";
import type { BackupKind, BackupResult } from "./backup";
import { redactUserPaths, scrubSecrets } from "./describe-error";
import { singleLine, type Logger } from "./log";

/**
 * The latest backup runs on this PC, read by Settings > Backup status and the copy reminder.
 * A JSON file, not a table: a restore replaces the database and would roll a table's history
 * back with it, and this is the PC's own state, not app data.
 */
export const BACKUP_STATUS_FILE_NAME = "backup-status.json";

/**
 * Where the status is kept. The machine file in the data folder is shared by everyone on the PC,
 * but a standard user cannot create it: only setup does, so a PC set up by an older release has
 * none until a Repair. The user file in userData, where older releases kept the status, is always
 * writable and takes over until then.
 */
export interface BackupStatusFiles {
  machine?: string;
  user: string;
}

/** No copy off this PC for this many days is overdue. The web page keeps the same number. */
export const BACKUP_COPY_OVERDUE_DAYS = 7;

/** Error text kept in the file; the web reader refuses anything longer. */
export const MAX_STATUS_MESSAGE = 1000;

export interface BackupStatus {
  version: 1;
  lastAttempt: { at: string; kind: BackupKind; ok: boolean; error?: string };
  lastSuccess?: { at: string; kind: BackupKind; bytes: number };
  lastCopy?: { at: string; copyDir: string };
  lastCopyError?: { at: string; copyDir: string; message: string };
}

export type BackupOutcome = { result: BackupResult; copyDir?: string } | { error: unknown };

export const MAX_STATUS_FILE_BYTES = 64 * 1024;

function messageOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return singleLine(redactUserPaths(scrubSecrets(text))).slice(0, MAX_STATUS_MESSAGE);
}

/**
 * The status after one run. A failure keeps the last success and copy. A copy counts only when
 * it finished: a copy that failed part way (attachments) keeps the older copy and records why.
 */
export function nextBackupStatus(
  previous: BackupStatus | null,
  kind: BackupKind,
  outcome: BackupOutcome,
  now: Date,
): BackupStatus {
  const at = now.toISOString();
  if ("error" in outcome) {
    return {
      ...previous,
      version: 1,
      lastAttempt: { at, kind, ok: false, error: messageOf(outcome.error) },
    };
  }
  const { result, copyDir } = outcome;
  const status: BackupStatus = {
    ...previous,
    version: 1,
    lastAttempt: { at, kind, ok: true },
    lastSuccess: { at, kind, bytes: result.bytes },
  };
  if (!copyDir) return status;
  if (result.copyError) {
    status.lastCopyError = { at, copyDir, message: messageOf(result.copyError) };
  } else if (result.copy) {
    status.lastCopy = { at, copyDir };
    delete status.lastCopyError;
  }
  return status;
}

/**
 * True when nothing has been copied off this PC, not for BACKUP_COPY_OVERDUE_DAYS, or the copy
 * folder was changed and copying to the new one failed before it ever received a copy.
 */
export function copyOverdue(status: BackupStatus | null, now: Date): boolean {
  const last = status?.lastCopy ? Date.parse(status.lastCopy.at) : NaN;
  if (Number.isNaN(last)) return true;
  if (status?.lastCopyError && status.lastCopyError.copyDir !== status.lastCopy?.copyDir) {
    return true;
  }
  return now.getTime() - last > BACKUP_COPY_OVERDUE_DAYS * 24 * 60 * 60 * 1000;
}

const OPEN_RDONLY_NOFOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
const OPEN_WRONLY_NOFOLLOW = fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0);

/** The recorded status, or null when there is none or it cannot be read. */
export async function readBackupStatus(file: string): Promise<BackupStatus | null> {
  try {
    const linkStat = await fs.lstat(file);
    if (linkStat.isSymbolicLink() || !linkStat.isFile() || linkStat.size > MAX_STATUS_FILE_BYTES) {
      return null;
    }
    const fh = await fs.open(file, OPEN_RDONLY_NOFOLLOW);
    try {
      const fdStat = await fh.stat();
      if (
        !fdStat.isFile() ||
        fdStat.dev !== linkStat.dev ||
        fdStat.ino !== linkStat.ino ||
        fdStat.size > MAX_STATUS_FILE_BYTES
      ) {
        return null;
      }
      const parsed = JSON.parse(await fh.readFile("utf8")) as Partial<BackupStatus> | null;
      if (parsed?.version !== 1 || typeof parsed.lastAttempt?.at !== "string") return null;
      return parsed as BackupStatus;
    } finally {
      await fh.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

function statusFiles(files: BackupStatusFiles): string[] {
  return files.machine && files.machine !== files.user ? [files.machine, files.user] : [files.user];
}

function attemptTime(status: BackupStatus): number {
  const at = Date.parse(status.lastAttempt.at);
  return Number.isNaN(at) ? -Infinity : at;
}

/**
 * The newest status of the two files, by last attempt; the machine file wins a tie. A file that
 * was not written lately (the user file once the machine file exists, or the reverse when the
 * machine file could not be written) never hides a newer run.
 */
export async function readLatestBackupStatus(
  files: BackupStatusFiles,
): Promise<BackupStatus | null> {
  let latest: BackupStatus | null = null;
  for (const file of statusFiles(files)) {
    const status = await readBackupStatus(file);
    if (status && (!latest || attemptTime(status) > attemptTime(latest))) latest = status;
  }
  return latest;
}

async function exists(file: string): Promise<boolean> {
  return fs.lstat(file).then(
    () => true,
    () => false,
  );
}

/**
 * Records one run in the machine file, or in the user file when the machine file cannot be
 * written. It starts from the newest of the two, so the history in the user file carries over
 * once the machine file exists. No machine file is normal on a PC set up by an older release, so
 * that is not logged. Never throws: the status is a report, and a backup or restore must not fail
 * because it could not be written.
 */
export async function recordBackup(
  files: BackupStatusFiles,
  kind: BackupKind,
  outcome: BackupOutcome,
  log: Logger,
  now = new Date(),
): Promise<void> {
  let payload: string;
  try {
    const status = nextBackupStatus(await readLatestBackupStatus(files), kind, outcome, now);
    payload = JSON.stringify(status, null, 2);
  } catch (err) {
    log.warn(`[backup] could not record the backup status: ${messageOf(err)}`);
    return;
  }
  const [first, fallback] = statusFiles(files);
  try {
    await writeStatusFile(first, payload);
    return;
  } catch (err) {
    if (!fallback || (await exists(first))) {
      log.warn(
        `[backup] could not record the backup status in ${redactUserPaths(first)}: ${messageOf(err)}`,
      );
    }
    if (!fallback) return;
  }
  try {
    await writeStatusFile(fallback, payload);
  } catch (err) {
    log.warn(
      `[backup] could not record the backup status in ${redactUserPaths(fallback)}: ${messageOf(err)}`,
    );
  }
}

/**
 * Written whole to a temporary file and renamed over the old one so a reader never sees half a
 * file. Where the folder refuses new files, an existing regular file is rewritten in place.
 */
async function writeStatusFile(file: string, payload: string): Promise<void> {
  const tmp = `${file}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      const fh = await fs.open(tmp, "wx", 0o600);
      try {
        await fh.writeFile(payload, "utf8");
      } finally {
        await fh.close();
      }
      await fs.rename(tmp, file);
    } catch (writeErr) {
      await fs.unlink(tmp).catch(() => undefined);
      const code = (writeErr as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "EACCES" && code !== "EPERM") throw writeErr;
      // Shared-PC DataRoot is read-only to standard users while backup-status.json is pre-created writable.
      const linkStat = await fs.lstat(file);
      if (linkStat.isSymbolicLink() || !linkStat.isFile()) throw writeErr;
      const fh = await fs.open(file, OPEN_WRONLY_NOFOLLOW);
      try {
        const fdStat = await fh.stat();
        if (!fdStat.isFile() || fdStat.dev !== linkStat.dev || fdStat.ino !== linkStat.ino) {
          throw writeErr;
        }
        await fh.truncate(0);
        const buf = Buffer.from(payload, "utf8");
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, offset);
          offset += bytesWritten;
        }
      } finally {
        await fh.close();
      }
    }
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}
