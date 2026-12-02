import { connect, sql, type DbTarget } from "./db";

export interface Argon2VerifyLike {
  verify(hash: string, password: string): Promise<boolean>;
}

export interface AdminVerifyRow {
  UserId: number;
  PasswordHash: string;
}

export interface VerifyAdminDeps {
  findAdmins?: (target: DbTarget, identity: string) => Promise<AdminVerifyRow[]>;
}

async function queryAdminCandidates(target: DbTarget, identity: string): Promise<AdminVerifyRow[]> {
  const pool = await connect(target, target.database, 1);
  try {
    const r = await pool
      .request()
      .input("identity", sql.NVarChar(255), identity)
      .query<AdminVerifyRow>(
        "SELECT u.UserId, u.PasswordHash " +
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

/**
 * Verifies Modulus administrator credentials against auth.[User] + auth.Role
 * before permitting privileged desktop actions such as Tray Restore.
 */
export async function verifyAdminCredentials(
  target: DbTarget,
  argon2: Argon2VerifyLike,
  identity: string,
  password: string,
  deps?: VerifyAdminDeps,
): Promise<boolean> {
  const cleanId = identity.trim();
  if (!cleanId || !password) return false;
  let candidates: AdminVerifyRow[];
  try {
    candidates = await (deps?.findAdmins ?? queryAdminCandidates)(target, cleanId);
  } catch {
    return false;
  }
  for (const row of candidates) {
    if (!row?.PasswordHash) continue;
    try {
      if (await argon2.verify(row.PasswordHash, password)) return true;
    } catch {
      /* treat malformed hash as non-match */
    }
  }
  return false;
}
