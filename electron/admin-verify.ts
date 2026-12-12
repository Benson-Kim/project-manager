import { connect, sql, type DbTarget } from "./db";

export interface Argon2VerifyLike {
  verify(hash: string, password: string): Promise<boolean>;
}

export interface AdminVerifyRow {
  UserId: number;
  PasswordHash: string;
  LockedUntilUtc?: Date | null;
  IsLocked?: boolean;
}

export interface AdminVerifyResult {
  ok: boolean;
  userId?: number;
}

export interface VerifyAdminDeps {
  findAdmins?: (target: DbTarget, identity: string) => Promise<AdminVerifyRow[]>;
  recordAttempt?: (target: DbTarget, userId: number, success: boolean) => Promise<void>;
  recordLockedAttempt?: (target: DbTarget, userId: number) => Promise<void>;
  recordUnknownAttempt?: (target: DbTarget, identity: string) => Promise<void>;
}

export interface BackoffTracker {
  canAttempt(): { allowed: boolean; waitMs: number };
  recordFailure(): void;
  recordSuccess(): void;
}

const DUMMY_ADMIN_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$PCJEALieHd5bIPI5XWhTZg$c2HxtJMVUF1O4LbIOzDHRUFrclONLViFwsiFyJv3ivQ";

export function createBackoffTracker(opts?: {
  baseMs?: number;
  maxMs?: number;
  now?: () => number;
}): BackoffTracker {
  const baseMs = opts?.baseMs ?? 2_000;
  const maxMs = opts?.maxMs ?? 60_000;
  const now = opts?.now ?? Date.now;
  let failures = 0;
  let blockedUntil = -Infinity;

  return {
    canAttempt() {
      const remaining = blockedUntil - now();
      return remaining > 0 ? { allowed: false, waitMs: remaining } : { allowed: true, waitMs: 0 };
    },
    recordFailure() {
      failures += 1;
      const delay = Math.min(maxMs, baseMs * 2 ** (failures - 1));
      blockedUntil = now() + delay;
    },
    recordSuccess() {
      failures = 0;
      blockedUntil = -Infinity;
    },
  };
}

async function queryAdminCandidates(target: DbTarget, identity: string): Promise<AdminVerifyRow[]> {
  const pool = await connect(target, target.database, 1);
  try {
    const r = await pool
      .request()
      .input("identity", sql.NVarChar(255), identity)
      .query<AdminVerifyRow>(
        "SELECT u.UserId, u.PasswordHash, u.LockedUntilUtc, " +
          "CAST(CASE WHEN u.LockedUntilUtc IS NOT NULL AND u.LockedUntilUtc > SYSUTCDATETIME() THEN 1 ELSE 0 END AS BIT) AS IsLocked " +
          "FROM auth.[User] AS u " +
          "INNER JOIN auth.Role AS r ON r.RoleId = u.RoleId " +
          "WHERE (LOWER(u.Username) = LOWER(@identity) OR LOWER(u.Email) = LOWER(@identity)) " +
          "  AND u.IsActive = 1 AND u.IsDeleted = 0 AND r.Name = N'Admin'",
      );
    return r.recordset;
  } finally {
    await pool.close();
  }
}

async function defaultRecordAttempt(
  target: DbTarget,
  userId: number,
  success: boolean,
): Promise<void> {
  const pool = await connect(target, target.database, 1);
  try {
    await pool
      .request()
      .input("UserId", sql.Int, userId)
      .input("Success", sql.Bit, success)
      .input("IpAddress", sql.NVarChar(45), "localhost")
      .execute("dbo.usp_User_RecordLoginAttempt");
  } finally {
    await pool.close();
  }
}

async function defaultRecordLockedAttempt(target: DbTarget, userId: number): Promise<void> {
  const pool = await connect(target, target.database, 1);
  try {
    await pool
      .request()
      .input("ActorUserId", sql.Int, userId)
      .input("Action", sql.NVarChar(50), "LoginFailed")
      .input("EntityName", sql.NVarChar(128), "auth.User")
      .input("EntityId", sql.NVarChar(64), String(userId))
      .input("AfterJson", sql.NVarChar(sql.MAX), JSON.stringify({ reason: "desktop_admin_locked" }))
      .input("IpAddress", sql.NVarChar(45), "localhost")
      .execute("dbo.usp_Audit_Insert");
  } finally {
    await pool.close();
  }
}

async function defaultRecordUnknownAttempt(target: DbTarget): Promise<void> {
  const pool = await connect(target, target.database, 1);
  try {
    await pool
      .request()
      .input("Action", sql.NVarChar(50), "LoginFailed")
      .input("EntityName", sql.NVarChar(128), "auth.User")
      .input(
        "AfterJson",
        sql.NVarChar(sql.MAX),
        JSON.stringify({ reason: "desktop_admin_unknown" }),
      )
      .input("IpAddress", sql.NVarChar(45), "localhost")
      .execute("dbo.usp_Audit_Insert");
  } finally {
    await pool.close();
  }
}

export async function recordDesktopRestoreAudit(
  target: DbTarget,
  outcome: "succeeded" | "failed",
  detail?: string,
  actorUserId?: number,
): Promise<void> {
  const pool = await connect(target, target.database, 1);
  try {
    await pool
      .request()
      .input("ActorUserId", sql.Int, actorUserId ?? null)
      .input("Action", sql.NVarChar(50), "DesktopRestore")
      .input("EntityName", sql.NVarChar(128), "system.Backup")
      .input(
        "AfterJson",
        sql.NVarChar(sql.MAX),
        JSON.stringify({ outcome, ...(detail ? { detail } : {}) }),
      )
      .input("IpAddress", sql.NVarChar(45), "localhost")
      .execute("dbo.usp_Audit_Insert");
  } finally {
    await pool.close();
  }
}

function isRowLocked(row: AdminVerifyRow): boolean {
  if (row.IsLocked === true) return true;
  return Boolean(row.LockedUntilUtc && row.LockedUntilUtc.getTime() > Date.now());
}

/**
 * Verifies Modulus administrator credentials against auth.[User] + auth.Role
 * before permitting privileged desktop actions such as Tray Restore.
 */
export async function verifyAdminCredentialsWithUser(
  target: DbTarget,
  argon2: Argon2VerifyLike,
  identity: string,
  password: string,
  deps?: VerifyAdminDeps,
): Promise<AdminVerifyResult> {
  const cleanId = identity.trim();
  if (!cleanId || !password) return { ok: false };
  let candidates: AdminVerifyRow[];
  try {
    candidates = await (deps?.findAdmins ?? queryAdminCandidates)(target, cleanId);
  } catch {
    return { ok: false };
  }

  const recordAttempt =
    deps?.recordAttempt ?? (deps?.findAdmins ? async () => undefined : defaultRecordAttempt);
  const recordLockedAttempt =
    deps?.recordLockedAttempt ??
    (deps?.findAdmins ? async () => undefined : defaultRecordLockedAttempt);
  const recordUnknownAttempt =
    deps?.recordUnknownAttempt ??
    (deps?.findAdmins ? async () => undefined : defaultRecordUnknownAttempt);

  if (candidates.length === 0 || candidates.length > 1) {
    await argon2.verify(DUMMY_ADMIN_HASH, password).catch(() => false);
    await recordUnknownAttempt(target, cleanId).catch(() => undefined);
    return { ok: false };
  }

  const row = candidates[0];
  if (!row?.PasswordHash) return { ok: false };
  if (isRowLocked(row)) {
    await argon2.verify(DUMMY_ADMIN_HASH, password).catch(() => false);
    await recordLockedAttempt(target, row.UserId).catch(() => undefined);
    return { ok: false };
  }
  try {
    if (await argon2.verify(row.PasswordHash, password)) {
      await recordAttempt(target, row.UserId, true).catch(() => undefined);
      return { ok: true, userId: row.UserId };
    }
    await recordAttempt(target, row.UserId, false).catch(() => undefined);
  } catch {
    await recordAttempt(target, row.UserId, false).catch(() => undefined);
  }
  return { ok: false };
}

export async function verifyAdminCredentials(
  target: DbTarget,
  argon2: Argon2VerifyLike,
  identity: string,
  password: string,
  deps?: VerifyAdminDeps,
): Promise<boolean> {
  return (await verifyAdminCredentialsWithUser(target, argon2, identity, password, deps)).ok;
}
