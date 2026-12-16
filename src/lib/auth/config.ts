import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import {
  auditLockedLoginAttempt,
  auditLoginRateLimited,
  auditUnknownUsernameLoginFailure,
  getUserByUsername,
  recordIpLoginAttempt,
  recordLoginAttempt,
} from "@/modules/auth/repository/users";
import { loginInput } from "@/modules/auth/schemas/user";
import { getAuthUrl, getEnv } from "@/lib/env";
import { isAppError, isDatabaseOutage } from "@/lib/errors";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { limitFor, takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { withRequestContext } from "@/lib/request-context";
import { getUserPreference, type UserPreference } from "@/lib/repositories/user-preference";
import { DEFAULT_IDLE_TIMEOUT_MINUTES, isIdleExpired } from "./idle-timeout";
import { verifyPassword } from "./password";
import { consumeReauthHandoff } from "./reauth-handoff";
import { getSessionStamp } from "./session-stamp";
import { getTrustedIp } from "./trusted-ip";
import { ROLES, type Role } from "./types";

export { getTrustedIp };

/**
 * Auth.js v5 configuration : credentials provider + JWT session
 * strategy with a SessionVersion revocation stamp (no DB session table).
 * authorize() is the single login gatekeeper: IP fixed-window rate limit
 * (5/min, usp_LoginAttempt_Record), per-user lockout with backoff
 * (usp_User_RecordLoginAttempt — which also writes the Login/LoginFailed
 * audit rows in-proc), argon2id verification. Every failure returns null so
 * Auth.js surfaces ONE generic message — whether the username exists is never
 * revealed.
 */

export const MAX_SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
export const FORCED_CHANGE_MAX_IDLE_MINUTES = 15;

/** Auth.js keeps this in the encrypted JWT; the app-facing contract stays src/lib/auth/types.ts. */
export interface AppToken {
  userId: number;
  username: string;
  role: Role;
  sessionVersion: number;
  mustChangePassword: boolean;
  /** Absent on tokens minted before migration 060: the default and the token's iat stand in. */
  idleTimeoutMinutes?: number;
  lastActiveAt?: number;
  /** Immutable sign-in timestamp (epoch seconds) enforcing the 30-day absolute cap. */
  loginAt?: number;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function effectiveIdleTimeout(storedMinutes: number, mustChangePassword: boolean): number {
  if (!mustChangePassword) return storedMinutes;
  return storedMinutes === 0
    ? FORCED_CHANGE_MAX_IDLE_MINUTES
    : Math.min(storedMinutes, FORCED_CHANGE_MAX_IDLE_MINUTES);
}

/** Attempts per minute from one client address (STANDARDS §4). */
export const KNOWN_IP_LOGIN_LIMIT = 5;
/**
 * When no client address is known (no trusted proxy: direct, Compose, the
 * desktop) every client shares one window. 5 would let one wrong password lock
 * the whole office out for a minute; 60 still stops scripted guessing while the
 * per-user lockout stays the primary control (ADR-0031).
 */
export const SHARED_LOGIN_LIMIT = 60;
/**
 * An argon2id hash of a random string, verified when the username is unknown or
 * locked so the response takes as long as for a valid account: timing never
 * distinguishes unknown, locked, or inactive usernames (ADR-0031).
 */
export const UNKNOWN_USER_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$PCJEALieHd5bIPI5XWhTZg$c2HxtJMVUF1O4LbIOzDHRUFrclONLViFwsiFyJv3ivQ";

function requireAuthSecret(): void {
  const secret = process.env.AUTH_SECRET;
  // STANDARDS §4: >= 32 random bytes, provided via CI/CD variables / host env
  // only. Checked at first use so `next build` needs no secrets.
  if (!secret || secret.length < 32 || secret.startsWith("generate-me")) {
    throw new Error("AUTH_SECRET must be set to at least 32 random characters");
  }
  getAuthUrl();
}

const RATE_LIMIT_AUDIT_COOLDOWN_MS = 60_000;
const MAX_RATE_LIMIT_AUDIT_KEYS = 500;
const rateLimitAuditAt = new Map<string, number>();

function shouldAuditRateLimit(ip: string): boolean {
  const now = Date.now();
  const last = rateLimitAuditAt.get(ip);
  if (last !== undefined && now - last < RATE_LIMIT_AUDIT_COOLDOWN_MS) {
    return false;
  }
  rateLimitAuditAt.delete(ip);
  if (rateLimitAuditAt.size >= MAX_RATE_LIMIT_AUDIT_KEYS) {
    const oldest = rateLimitAuditAt.keys().next().value;
    if (oldest !== undefined) rateLimitAuditAt.delete(oldest);
  }
  rateLimitAuditAt.set(ip, now);
  return true;
}

/** Reset the per-IP rate-limit audit throttle map (tests only). */
export function resetRateLimitAuditThrottle(): void {
  rateLimitAuditAt.clear();
}

async function verifyPasswordOrOverloaded(
  hash: string,
  password: string,
): Promise<boolean | "overloaded"> {
  try {
    return await verifyPassword(hash, password);
  } catch (err) {
    if (isAppError(err) && err.code === "RATE_LIMITED") {
      logRefusal("auth-argon2", "overloaded");
      return "overloaded";
    }
    throw err;
  }
}

/** Exported for unit tests: the single login gatekeeper (see module JSDoc). */
export async function authorizeCredentials(
  credentials: unknown,
  request: { headers?: Headers },
): Promise<{ id: string; appToken: AppToken } | null> {
  requireAuthSecret();

  const parsed = loginInput.safeParse(credentials);
  if (!parsed.success) return null;
  const { username, password } = parsed.data;

  const rawReauth =
    credentials && typeof credentials === "object" && "reauthToken" in credentials
      ? (credentials as { reauthToken?: unknown }).reauthToken
      : undefined;
  const reauthUserId = consumeReauthHandoff(rawReauth, username);

  const { TRUSTED_PROXY_COUNT } = getEnv();
  const resolvedIp = resolveTrustedIp(request.headers, TRUSTED_PROXY_COUNT);
  const ip = resolvedIp.ip;
  if (resolvedIp.anomaly) {
    logRefusal("auth-login", resolvedIp.anomaly);
  }

  // A verified post-password-change handoff skips the limits; everyone else meets them before any
  // credential work.
  if (reauthUserId === null) {
    if (ip === "unknown") {
      const compositeSlot = takeSlot(`auth:unknown:${username.toLowerCase()}`, limitFor("auth"));
      if (!compositeSlot.allowed) {
        logRefusal("auth-login", "unknown-ip-username-rate-limited");
        return null;
      }
    }
    const rate = await recordIpLoginAttempt(
      ip,
      ip === "unknown" ? SHARED_LOGIN_LIMIT : KNOWN_IP_LOGIN_LIMIT,
    );
    if (!rate.Allowed) {
      logRefusal("auth-login", "ip-rate-limited");
      if (shouldAuditRateLimit(ip)) {
        await auditLoginRateLimited(ip).catch(() => undefined);
      }
      return null;
    }
  }

  // An unknown username still audits a LoginFailed row, after a
  // verification that costs the same as a real one.
  const user = await getUserByUsername(username);
  if (!user) {
    await verifyPasswordOrOverloaded(UNKNOWN_USER_HASH, password);
    await auditUnknownUsernameLoginFailure(ip);
    return null;
  }

  if (reauthUserId !== null && user.UserId !== reauthUserId) {
    logRefusal("auth-login", "reauth-mismatch");
    await verifyPasswordOrOverloaded(UNKNOWN_USER_HASH, password);
    return null;
  }

  // SQL Server's own clock decides when the row carries it.
  const isLocked =
    user.IsLocked === true ||
    Boolean(user.LockedUntilUtc && user.LockedUntilUtc.getTime() > Date.now());
  if (isLocked) {
    await verifyPasswordOrOverloaded(UNKNOWN_USER_HASH, password);
    await auditLockedLoginAttempt(user.UserId, ip).catch(() => undefined);
    return null;
  }

  // Verify the hash, then record the outcome (in-proc audit).
  const ok = await verifyPasswordOrOverloaded(user.PasswordHash, password);
  if (ok === "overloaded") return null;
  if (!ok || !user.IsActive) {
    try {
      await recordLoginAttempt(user.UserId, false, ip);
    } catch (err) {
      if (!(isAppError(err) && err.code === "NOT_FOUND")) {
        throw err;
      }
    }
    return null;
  }
  try {
    await recordLoginAttempt(user.UserId, true, ip);
  } catch (err) {
    if (isAppError(err) && (err.code === "VALIDATION" || err.code === "NOT_FOUND")) {
      return null;
    }
    throw err;
  }
  const preference = await getUserPreference(user.UserId).catch((err) => {
    if (isDatabaseOutage(err)) throw err;
    return null;
  });
  const now = nowSeconds();
  const idleTimeoutMinutes = effectiveIdleTimeout(
    preference?.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES,
    user.MustChangePassword,
  );

  return {
    // Auth.js requires a string id; the numeric id travels in appToken.
    id: String(user.UserId),
    appToken: {
      userId: user.UserId,
      username: user.Username,
      role: user.RoleName,
      sessionVersion: user.SessionVersion,
      mustChangePassword: user.MustChangePassword,
      idleTimeoutMinutes,
      lastActiveAt: now,
      loginAt: now,
    } satisfies AppToken,
  };
}

const nextAuth = NextAuth({
  session: {
    strategy: "jwt",
    // The cap for an idle sign-out of Never; each user's shorter idle time is
    // enforced in the jwt callback and the proxy.
    maxAge: MAX_SESSION_LIFETIME_SECONDS,
  },
  pages: {
    signIn: "/login",
  },
  // Required by Auth.js to serve at all; its URLs come from AUTH_URL (set by
  // Compose and the desktop host, ADR-0032), not from the Host header.
  trustHost: true,
  providers: [
    Credentials({
      credentials: {
        username: {},
        password: {},
      },
      authorize: (credentials, request) => authorizeCredentials(credentials, request),
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user && "appToken" in user) {
        const incoming = user.appToken as AppToken;
        const now = nowSeconds();
        token.appToken = {
          ...incoming,
          lastActiveAt: incoming.lastActiveAt ?? now,
          loginAt: incoming.loginAt ?? now,
        };
        return token;
      }
      const appToken = token.appToken as AppToken | undefined;
      if (!appToken) return null;

      const now = nowSeconds();
      const loginAt = appToken.loginAt ?? token.iat ?? 0;
      if (now - loginAt > MAX_SESSION_LIFETIME_SECONDS) {
        return null;
      }

      const currentIdle = appToken.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES;
      const lastActiveAt = appToken.lastActiveAt ?? token.iat ?? 0;
      // Checked before DB lookup / update too, so POSTing to the session route cannot revive an idle session.
      if (isIdleExpired(lastActiveAt, currentIdle, now)) {
        return null;
      }

      let stamp: Awaited<ReturnType<typeof getSessionStamp>> = null;
      try {
        stamp = await getSessionStamp(appToken.userId);
      } catch (err) {
        if (isDatabaseOutage(err)) {
          // Keep an otherwise valid token intact during transient DB outages rather than
          // signing the user out; auth.getSession() re-validates via getSessionStamp and fails closed.
          return token;
        }
        return null;
      }
      if (!stamp || !stamp.isActive || stamp.sessionVersion !== appToken.sessionVersion) {
        return null;
      }
      if (!stamp.role || !(ROLES as readonly string[]).includes(stamp.role)) {
        return null;
      }

      let preference: UserPreference | null = null;
      try {
        preference = await getUserPreference(appToken.userId);
      } catch (err) {
        if (isDatabaseOutage(err)) return token;
        preference = null;
      }
      const syncedIdle = effectiveIdleTimeout(
        preference?.idleTimeoutMinutes ?? currentIdle,
        stamp.mustChangePassword,
      );
      if (isIdleExpired(lastActiveAt, syncedIdle, now)) {
        return null;
      }

      token.appToken = {
        userId: appToken.userId,
        username: stamp.username,
        role: stamp.role,
        sessionVersion: stamp.sessionVersion,
        mustChangePassword: stamp.mustChangePassword,
        idleTimeoutMinutes: syncedIdle,
        // Never keep forced-password-change tokens alive indefinitely via background session polling.
        lastActiveAt: stamp.mustChangePassword ? lastActiveAt : now,
        loginAt,
      };
      return token;
    },
    session({ session, token }) {
      if (token.appToken) {
        session.appToken = token.appToken as AppToken;
      }
      return session;
    },
    redirect({ url, baseUrl }) {
      if (/^\/(?![/\\])[^\r\n\0]*$/.test(url)) {
        return `${baseUrl}${url}`;
      }
      try {
        const target = new URL(url);
        const base = new URL(baseUrl);
        if (
          (target.protocol === "http:" || target.protocol === "https:") &&
          target.origin === base.origin &&
          !/[\r\n\0]/.test(url)
        ) {
          return target.toString();
        }
      } catch {
        // Malformed callbackUrl falls back safely to baseUrl instead of throwing TypeError.
      }
      return baseUrl;
    },
  },
});

export const { auth, signIn, signOut, unstable_update: updateSession } = nextAuth;

export const handlers: typeof nextAuth.handlers = {
  GET: (request) => withRequestContext(request, () => nextAuth.handlers.GET(request)),
  POST: (request) => withRequestContext(request, () => nextAuth.handlers.POST(request)),
};
