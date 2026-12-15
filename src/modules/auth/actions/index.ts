"use server";

import { AuthError } from "next-auth";
import { auth as authProvider } from "@/lib/auth/provider";
import { getClientIp } from "@/lib/auth/client-ip";
import { signIn, signOut, updateSession } from "@/lib/auth/config";
import { UNKNOWN_USER_HASH } from "@/lib/auth/config";
import { idleTimeoutInput } from "@/lib/auth/idle-timeout";
import { verifyPassword } from "@/lib/auth/password";
import { containsAccountIdentifier } from "@/lib/auth/password-policy";
import { issueReauthHandoff } from "@/lib/auth/reauth-handoff";
import { isAppError, isDatabaseTimeout, isDatabaseUnavailable } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { action, type ActionResult } from "@/lib/action";
import { takeUserSlot } from "@/lib/rate-limit";
import { setIdleTimeout } from "@/lib/repositories/user-preference";
import { deactivateAlertSubscriptionsByUser } from "@/modules/todo-items/repository/alert-subscriptions";
import {
  auditChangePasswordFailed,
  auditLogout,
  bumpSessionVersion,
  getUserById,
  getUserByUsername,
  recordLoginAttempt,
  setPassword,
} from "../repository/users";
import { changePasswordInput, loginInput } from "../schemas/user";

/**
 * Auth server actions. All but setIdleTimeoutAction sit OUTSIDE the action() wrapper deliberately:
 * login/change-password run without (or while replacing) a session, and their
 * failure copy must stay generic (STANDARDS §4) rather than field-mapped.
 * CSRF: Server Actions are origin-checked by Next; the Auth.js routes carry
 * their own CSRF token.
 */

export async function loginAction(
  _prev: ActionResult<never> | null,
  formData: FormData,
): Promise<ActionResult<never>> {
  if (!(formData instanceof FormData)) {
    return { ok: false, error: { code: "VALIDATION", message: messages.auth.loginFailed } };
  }
  const parsed = loginInput.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    // Same generic message as a wrong password — no enumeration surface.
    return { ok: false, error: { code: "VALIDATION", message: messages.auth.loginFailed } };
  }

  try {
    await signIn("credentials", {
      username: parsed.data.username,
      password: parsed.data.password,
      redirectTo: "/",
    });
    // signIn redirects on success (NEXT_REDIRECT is rethrown by the catch).
    return { ok: false, error: { code: "INTERNAL", message: messages.errors.INTERNAL } };
  } catch (err) {
    if (err instanceof AuthError) {
      // A database that can't be reached fails every sign-in alike, so naming it reveals
      // nothing about the account; calling it a wrong password sent the client hunting
      // for a forgotten one while the database was down (2026-10-12).
      if (isDatabaseUnavailable((err.cause as { err?: unknown } | undefined)?.err)) {
        return {
          ok: false,
          error: { code: "INTERNAL", message: messages.auth.databaseUnavailable },
        };
      }
      return {
        ok: false,
        error: { code: "UNAUTHENTICATED", message: messages.auth.loginFailed },
      };
    }
    throw err; // NEXT_REDIRECT and unexpected errors propagate
  }
}

export async function logoutAction(): Promise<void> {
  await endSession("/login");
}

/** The browser's idle watcher: the same sign-out, landing on the expiry notice. */
export async function idleSignOutAction(): Promise<void> {
  await endSession("/login?reason=expired");
}

async function endSession(redirectTo: string): Promise<void> {
  let session: Awaited<ReturnType<typeof authProvider.getSession>> = null;
  try {
    session = await authProvider.getSession({ allowMustChangePassword: true });
  } catch {
    // Best-effort cleanup: DB outages must still clear the browser's session cookie.
  }

  if (session) {
    const ip = await getClientIp();
    try {
      // Retire push subscriptions first so the browser stops receiving this
      // user's to-do notifications the moment they sign out.
      await deactivateAlertSubscriptionsByUser(session.userId, session.userId);
    } catch {
      // Isolated: push cleanup failures must never skip server-side revocation or audit.
    }
    try {
      await bumpSessionVersion(session.userId, session.userId, ip);
    } catch {
      // Isolated: continue to audit and cookie clear.
    }
    try {
      await auditLogout(session.userId, ip);
    } catch {
      // Isolated: continue to cookie clear.
    }
  }

  await signOut({ redirectTo });
}

function mapActionDbError(err: unknown): ActionResult<never> {
  if (isAppError(err) && err.code === "RATE_LIMITED") {
    return {
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    };
  }
  if (isDatabaseUnavailable(err)) {
    // Not the sign-in wording: this is the password change, and the user is signed in.
    return {
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.databaseUnavailable },
    };
  }
  if (isDatabaseTimeout(err)) {
    return {
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.databaseTimeout },
    };
  }
  return { ok: false, error: { code: "INTERNAL", message: messages.errors.INTERNAL } };
}

type PasswordVerifyResult = { ok: true; matched: boolean } | { ok: false; rateLimited: true };

async function verifyPasswordSafe(hash: string, password: string): Promise<PasswordVerifyResult> {
  try {
    return { ok: true, matched: await verifyPassword(hash, password) };
  } catch (err) {
    if (isAppError(err) && err.code === "RATE_LIMITED") {
      return { ok: false, rateLimited: true };
    }
    throw err;
  }
}

export async function changePasswordAction(
  _prev: ActionResult<never> | null,
  formData: FormData,
): Promise<ActionResult<never>> {
  let session: Awaited<ReturnType<typeof authProvider.requireSession>>;
  try {
    session = await authProvider.requireSession({ allowMustChangePassword: true });
  } catch (err) {
    // Checking the session reads the account. A database that is reopening is not
    // a signed-out user: saying "Sign in to continue" then sent a new admin, who
    // was signed in, looking for a problem with the sign-in (2026-12-14).
    if (isDatabaseUnavailable(err) || isDatabaseTimeout(err)) return mapActionDbError(err);
    return {
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
    };
  }

  if (!(formData instanceof FormData)) {
    return { ok: false, error: { code: "VALIDATION", message: messages.errors.VALIDATION } };
  }

  if (!takeUserSlot("passwordChanges", session.userId).allowed) {
    return {
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    };
  }

  const parsed = changePasswordInput.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".") || "_";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return {
      ok: false,
      error: { code: "VALIDATION", message: messages.errors.VALIDATION, fieldErrors },
    };
  }

  const ip = await getClientIp();
  let user: Awaited<ReturnType<typeof getUserByUsername>> = null;
  try {
    const account = await getUserById(session.userId, session.userId);
    if (!account.IsActive) {
      const dummy = await verifyPasswordSafe(UNKNOWN_USER_HASH, parsed.data.currentPassword);
      if (!dummy.ok) {
        return {
          ok: false,
          error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
        };
      }
      await signOut({ redirect: false }).catch(() => undefined);
      return {
        ok: false,
        error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
      };
    }
    user = await getUserByUsername(account.Username);
  } catch (err) {
    if (isAppError(err) && err.code === "NOT_FOUND") {
      const dummy = await verifyPasswordSafe(UNKNOWN_USER_HASH, parsed.data.currentPassword);
      if (!dummy.ok) {
        return {
          ok: false,
          error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
        };
      }
      return {
        ok: false,
        error: {
          code: "VALIDATION",
          message: messages.errors.VALIDATION,
          fieldErrors: { currentPassword: [messages.auth.currentPasswordWrong] },
        },
      };
    }
    return mapActionDbError(err);
  }

  if (!user || user.UserId !== session.userId || !user.IsActive) {
    const dummy = await verifyPasswordSafe(UNKNOWN_USER_HASH, parsed.data.currentPassword);
    if (!dummy.ok) {
      return {
        ok: false,
        error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
      };
    }
    return {
      ok: false,
      error: {
        code: "VALIDATION",
        message: messages.errors.VALIDATION,
        fieldErrors: { currentPassword: [messages.auth.currentPasswordWrong] },
      },
    };
  }

  const isLocked =
    user.IsLocked === true ||
    Boolean(user.LockedUntilUtc && user.LockedUntilUtc.getTime() > Date.now());
  if (isLocked) {
    const dummy = await verifyPasswordSafe(UNKNOWN_USER_HASH, parsed.data.currentPassword);
    if (!dummy.ok) {
      return {
        ok: false,
        error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
      };
    }
    await auditChangePasswordFailed(user.UserId, ip, "locked").catch(() => undefined);
    return {
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    };
  }

  const verified = await verifyPasswordSafe(user.PasswordHash, parsed.data.currentPassword);
  if (!verified.ok) {
    return {
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    };
  }
  if (!verified.matched) {
    await recordLoginAttempt(user.UserId, false, ip).catch(() => undefined);
    await auditChangePasswordFailed(user.UserId, ip, "wrong_current_password").catch(
      () => undefined,
    );
    return {
      ok: false,
      error: {
        code: "VALIDATION",
        message: messages.errors.VALIDATION,
        fieldErrors: { currentPassword: [messages.auth.currentPasswordWrong] },
      },
    };
  }

  if (
    parsed.data.newPassword === parsed.data.currentPassword ||
    containsAccountIdentifier(parsed.data.newPassword, [user.Username, user.DisplayName])
  ) {
    return {
      ok: false,
      error: {
        code: "VALIDATION",
        message: messages.errors.VALIDATION,
        fieldErrors: {
          newPassword: [
            parsed.data.newPassword === parsed.data.currentPassword
              ? messages.auth.newPasswordSame
              : messages.auth.passwordContainsName,
          ],
        },
      },
    };
  }

  try {
    // Bumps SessionVersion (revokes every session incl. this one).
    await setPassword(user.UserId, parsed.data.newPassword, user.UserId, false, ip);
  } catch (err) {
    if (isAppError(err) && err.code === "FORBIDDEN_ROW") {
      await signOut({ redirect: false }).catch(() => undefined);
      return {
        ok: false,
        error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
      };
    }
    return mapActionDbError(err);
  }

  // Always retire existing push subscriptions after credential rotation (success and failure alike).
  try {
    await deactivateAlertSubscriptionsByUser(session.userId, session.userId);
  } catch {
    // Best-effort; continue to re-authentication.
  }

  const reauthToken = issueReauthHandoff(user.UserId, user.Username);

  try {
    await signIn("credentials", {
      username: user.Username,
      password: parsed.data.newPassword,
      reauthToken,
      redirectTo: "/",
    });
    return { ok: false, error: { code: "INTERNAL", message: messages.errors.INTERNAL } };
  } catch (err) {
    if (err instanceof AuthError) {
      // Password was changed but re-login failed. The old cookie is now
      // stale (SessionVersion was bumped), so clear it before returning.
      await signOut({ redirect: false });
      return {
        ok: false,
        error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
      };
    }
    throw err;
  }
}

/**
 * The user's own idle sign-out time, keyed on the session only. updateSession
 * re-reads it from the database into the cookie at once (the jwt callback
 * ignores any value a request carries).
 */
export const setIdleTimeoutAction = action({
  name: "auth.setIdleTimeout",
  schema: idleTimeoutInput,
  permission: "settings:update",
  handler: async (input, ctx) => {
    await setIdleTimeout(ctx.session.userId, input.idleTimeoutMinutes, await getClientIp());
    await updateSession({});
    return { idleTimeoutMinutes: input.idleTimeoutMinutes };
  },
});
