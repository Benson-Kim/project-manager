import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";
import { backupStatusSchema, type BackupStatus } from "../schemas/backup-status";

/**
 * This PC's backup-status.json files, which the desktop app passes in: the machine file in
 * BACKUP_STATUS_FILE first, then this user's own in BACKUP_STATUS_USER_FILE, where the desktop
 * app records the status while the PC has no machine file. Empty in the web edition, where the
 * env is empty and there is no backup status to show.
 */
export function backupStatusFiles(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const files: string[] = [];
  for (const value of [env.BACKUP_STATUS_FILE, env.BACKUP_STATUS_USER_FILE]) {
    const file = value?.trim();
    if (file && path.isAbsolute(file) && !files.includes(file)) files.push(file);
  }
  return files;
}

const MAX_STATUS_FILE_BYTES = 64 * 1024;
const OPEN_RDONLY_NOFOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

/** The recorded status, or null when nothing is recorded yet or the file cannot be read. */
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
      const parsed = backupStatusSchema.safeParse(JSON.parse(await fh.readFile("utf8")));
      return parsed.success ? parsed.data : null;
    } finally {
      await fh.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

/**
 * The newest status of the files, by last attempt; the first file wins a tie. The same rule as
 * the desktop app's, so the page and the tray reminder report the same run.
 */
export async function readLatestBackupStatus(
  files: readonly string[],
): Promise<BackupStatus | null> {
  let latest: BackupStatus | null = null;
  for (const file of files) {
    const status = await readBackupStatus(file);
    if (
      status &&
      (!latest || Date.parse(status.lastAttempt.at) > Date.parse(latest.lastAttempt.at))
    ) {
      latest = status;
    }
  }
  return latest;
}
