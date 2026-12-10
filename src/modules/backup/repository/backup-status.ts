import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";
import { backupStatusSchema, type BackupStatus } from "../schemas/backup-status";

/**
 * This PC's backup-status.json, which the desktop app passes in BACKUP_STATUS_FILE. Null in the
 * web edition, where the env is empty and there is no backup status to show.
 */
export function backupStatusFile(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const file = env.BACKUP_STATUS_FILE?.trim();
  return file && path.isAbsolute(file) ? file : null;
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
