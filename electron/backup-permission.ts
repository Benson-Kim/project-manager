import { connect, sql, type DbTarget } from "./db";

/**
 * RESTORE VERIFYONLY, FILELISTONLY and HEADERONLY all demand CREATE DATABASE
 * permission even though they create nothing. Without it a backup can still be
 * written, but never read back, verified or restored.
 *
 * Provisioning grants it, and the installer runs provisioning only on a PC that
 * has no database engine yet. A PC set up by an earlier build therefore keeps
 * the login it was given, and no update puts that right on its own: the offer
 * in main.ts is the only path back.
 */
export interface BackupPermissionDeps {
  /** Seam for the tests; defaults to a real pool. */
  open?: (target: DbTarget, database: string) => Promise<sql.ConnectionPool>;
}

/**
 * True when this login can verify and restore a backup, false when it cannot,
 * and null when the question could not be put to the engine at all.
 *
 * Read-only, and it never throws: a check that cannot run must not stop the app
 * starting, and "the engine is down" must not be mistaken for "the permission
 * is missing" — that would offer a repair for a fault a repair cannot fix.
 */
export async function canVerifyBackups(
  target: DbTarget,
  deps: BackupPermissionDeps = {},
): Promise<boolean | null> {
  const open = deps.open ?? ((t, database) => connect(t, database, 1));
  let pool: sql.ConnectionPool;
  try {
    pool = await open(target, target.database);
  } catch {
    return null;
  }
  try {
    const r = await pool
      .request()
      .query<{ granted: number }>(
        "SELECT HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') AS granted",
      );
    const granted = r.recordset[0]?.granted;
    return granted === undefined || granted === null ? null : granted === 1;
  } catch {
    return null;
  } finally {
    await pool.close();
  }
}
