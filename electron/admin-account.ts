import crypto from "crypto";
import { connect, sql, type DbTarget } from "./db";
import type { Logger } from "./log";

/** The subset of the `argon2` package we use (loaded from the Next standalone bundle). */
export interface Argon2Like {
  argon2id: number;
  hash(
    password: string,
    options: { type: number; memoryCost: number; timeCost: number; parallelism: number },
  ): Promise<string>;
}

export const ADMIN_USERNAME = "admin";

/**
 * Human-friendly one-time password (no 0/O/1/l/I). The user must replace it at
 * first login: MustChangePassword = 1 is enforced by src/proxy.ts.
 */
export function generateInitialPassword(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let s = "";
    for (let i = 0; i < 4; i++) s += alphabet[crypto.randomInt(alphabet.length)];
    groups.push(s);
  }
  return groups.join("-");
}

/** STANDARDS §4 argon2id parameters — identical to scripts/hash-password.mjs. */
export function hashPassword(argon2: Argon2Like, password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export interface NewAdminPassword {
  password: string;
  /** An earlier password was handed out, and stops working. */
  replaced: boolean;
}

/**
 * True only while the administrator is the one account, nobody has ever signed in and no lost
 * password was replaced. MustChangePassword alone is not enough: it is also set after a reset on
 * a PC full of data, where showing a new password at start-up would let anyone in.
 */
const NEVER_SIGNED_IN = `CAST(CASE WHEN
    (SELECT COUNT(*) FROM auth.[User]) = 1
    AND EXISTS (SELECT 1 FROM auth.[User]
                 WHERE Username = @username AND IsDeleted = 0 AND MustChangePassword = 1)
    AND NOT EXISTS (SELECT 1 FROM audit.AuditLog
                     WHERE Action IN (N'Login', N'SetPassword', N'ResetAdminPassword'))
  THEN 1 ELSE 0 END AS BIT)`;

/**
 * Make sure somebody can sign in as administrator. Checked on every launch (not a "first run"
 * flag): a failed first start, or a first password nobody kept, is put right by opening the app
 * again. Returns the new password when one was made.
 */
export async function ensureAdminAccount(
  target: DbTarget,
  argon2: Argon2Like,
  log: Logger,
): Promise<NewAdminPassword | null> {
  const pool = await connect(target, target.database, 1);
  try {
    const r = await pool
      .request()
      .input("username", sql.NVarChar, ADMIN_USERNAME)
      .query<{ n: number; neverSignedIn: boolean }>(
        `SELECT COUNT(*) AS n, ${NEVER_SIGNED_IN} AS neverSignedIn
           FROM auth.[User] u JOIN auth.Role r ON r.RoleId = u.RoleId
          WHERE r.Name = N'Admin' AND u.IsDeleted = 0 AND u.IsActive = 1`,
      );
    const { n, neverSignedIn } = r.recordset[0];
    if (n > 0 && !neverSignedIn) return null;
    log.warn(
      n > 0
        ? "[admin] nobody has signed in yet — making a new first password"
        : "[admin] no active administrator — creating one",
    );
    return { password: await setAdminPassword(pool, argon2, "BootstrapAdmin"), replaced: n > 0 };
  } finally {
    await pool.close();
  }
}

/** Replaces a lost administrator password. Call only after a Windows administrator approved it. */
export async function resetAdminPassword(
  target: DbTarget,
  argon2: Argon2Like,
  log: Logger,
): Promise<string> {
  const pool = await connect(target, target.database, 1);
  try {
    const password = await setAdminPassword(pool, argon2, "ResetAdminPassword");
    log.warn("[admin] the administrator password was replaced after Windows approval");
    return password;
  } finally {
    await pool.close();
  }
}

async function setAdminPassword(
  pool: sql.ConnectionPool,
  argon2: Argon2Like,
  action: "BootstrapAdmin" | "ResetAdminPassword",
): Promise<string> {
  const password = generateInitialPassword();
  const hash = await hashPassword(argon2, password);
  const result = await pool
    .request()
    .input("username", sql.NVarChar, ADMIN_USERNAME)
    .input("hash", sql.NVarChar, hash)
    .input("action", sql.NVarChar, action)
    .query<{ outcome: string }>(
      `SET XACT_ABORT ON;
       BEGIN TRAN;
       DECLARE @roleId INT = (SELECT RoleId FROM auth.Role WHERE Name = N'Admin');
       IF @roleId IS NULL THROW 50000, N'Admin role missing (seed 026 not applied)', 1;
       IF EXISTS (SELECT 1 FROM auth.[User] WHERE Username = @username AND IsDeleted = 0)
       BEGIN
           UPDATE auth.[User]
              SET PasswordHash = @hash, RoleId = @roleId, IsActive = 1, MustChangePassword = 1,
                  FailedLoginCount = 0, LastFailedLoginUtc = NULL, LockedUntilUtc = NULL, SessionVersion = SessionVersion + 1,
                  UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = 0
            WHERE Username = @username AND IsDeleted = 0;
           SELECT N'updated' AS outcome;
       END
       ELSE
       BEGIN
           INSERT INTO auth.[User] (Username, PasswordHash, DisplayName, RoleId, MustChangePassword, CreatedBy)
           VALUES (@username, @hash, N'Administrator', @roleId, 1, 0);
           SELECT N'created' AS outcome;
       END
       -- Seed 029 gives migrated to-dos and their alerts to the administrator, but on a new
       -- desktop database it runs before this account exists (the admin seed is skipped there).
       DECLARE @adminId INT = (SELECT UserId FROM auth.[User] WHERE Username = @username AND IsDeleted = 0);
       UPDATE app.TodoItem SET CreatedBy = @adminId WHERE CreatedBy = 0;
       UPDATE app.TodoAlert SET CreatedBy = @adminId WHERE CreatedBy = 0;
       INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson, IpAddress)
       VALUES (@adminId, @action, N'auth.User', CAST(@adminId AS NVARCHAR(64)), N'{"source":"desktop"}', N'localhost');
       EXEC dbo.usp_CalendarFeed_RevokeAllForUser @UserId = @adminId, @ActorUserId = @adminId;
       COMMIT;`,
    );
  if (!result.recordset[0]?.outcome) throw new Error("Administrator account could not be saved");
  return password;
}
