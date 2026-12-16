import { cache } from "react";
import { AppError } from "../errors";
import { auth as authJs } from "./config";
import { getSessionStamp } from "./session-stamp";
import { ROLES, type AuthProvider, type Session, type SessionOptions } from "./types";

/**
 * Resolve and revoke-check the caller's session at most once per React Server
 * Component request; outside an RSC render React's cache passes straight through.
 */
const loadVerifiedSession = cache(async (): Promise<Session | null> => {
  const session = await authJs();
  const token = session?.appToken;
  if (!token) return null;

  const stamp = await getSessionStamp(token.userId);
  if (!stamp || !stamp.isActive || stamp.sessionVersion !== token.sessionVersion) {
    return null; // revoked, deactivated or deleted — treat as signed out
  }
  if (
    !(ROLES as readonly string[]).includes(token.role) ||
    !stamp.role ||
    !(ROLES as readonly string[]).includes(stamp.role)
  ) {
    return null; // minted or stored with a role retired by ADR-0021 — fail closed
  }

  return {
    userId: token.userId,
    username: stamp.username,
    role: stamp.role,
    mustChangePassword: stamp.mustChangePassword,
  };
});

/**
 * Auth.js-backed provider (module #4; replaces the ADR-0015 dev stub — the
 * AUTH_DEV_BYPASS path is gone). Sessions are real JWTs whose SessionVersion,
 * active flag, role, username, and MustChangePassword state are re-checked
 * against the database on every request (ADR-0017 revocation).
 */
export const auth: AuthProvider = {
  async getSession(opts?: SessionOptions): Promise<Session | null> {
    const resolved = await loadVerifiedSession();
    if (!resolved) return null;
    if (resolved.mustChangePassword && !opts?.allowMustChangePassword) {
      return null; // forced password change — refuse app/action/API access
    }
    return resolved;
  },
  async requireSession(opts?: SessionOptions): Promise<Session> {
    const session = await auth.getSession(opts);
    if (!session) throw new AppError("UNAUTHENTICATED", "Sign in to continue");
    return session;
  },
};
