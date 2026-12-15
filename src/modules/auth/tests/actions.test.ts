import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CredentialsRow } from "../schemas/user";

// next-auth's runtime needs next/server (unresolvable under vitest, LESSONS
// §11) — mock the framework; the AuthError class here is the one actions.ts
// imports, so instanceof checks work.
vi.mock("next-auth", () => {
  class AuthError extends Error {}
  return { AuthError, default: () => ({}) };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/lib/auth/config", () => ({
  UNKNOWN_USER_HASH: "$argon2id$stub-unknown",
  signIn: vi.fn(),
  signOut: vi.fn(),
  updateSession: vi.fn(),
}));
vi.mock("@/lib/auth/client-ip", () => ({
  getClientIp: vi.fn(),
}));
vi.mock("@/lib/repositories/user-preference", () => ({
  setIdleTimeout: vi.fn(),
}));
vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: vi.fn(), requireSession: vi.fn() },
}));
vi.mock("@/lib/auth/password", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/password")>()),
  verifyPassword: vi.fn(),
}));
vi.mock("@/modules/todo-items/repository/alert-subscriptions", () => ({
  deactivateAlertSubscriptionsByUser: vi.fn(),
}));
vi.mock("../repository/users", () => ({
  auditChangePasswordFailed: vi.fn(),
  auditLogout: vi.fn(),
  bumpSessionVersion: vi.fn(),
  getUserById: vi.fn(),
  getUserByUsername: vi.fn(),
  recordLoginAttempt: vi.fn(),
  setPassword: vi.fn(),
}));

import { AuthError } from "next-auth";
import { getClientIp } from "@/lib/auth/client-ip";
import { UNKNOWN_USER_HASH, signIn, signOut, updateSession } from "@/lib/auth/config";
import { verifyPassword } from "@/lib/auth/password";
import { auth as authProvider } from "@/lib/auth/provider";
import { resetReauthHandoffs } from "@/lib/auth/reauth-handoff";
import { AppError, DatabaseTimeoutError, DatabaseUnavailableError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { resetRateLimits } from "@/lib/rate-limit";
import { deactivateAlertSubscriptionsByUser } from "@/modules/todo-items/repository/alert-subscriptions";
import { setIdleTimeout } from "@/lib/repositories/user-preference";
import { changePasswordAction, loginAction, logoutAction, setIdleTimeoutAction } from "../actions";
import {
  auditChangePasswordFailed,
  auditLogout,
  bumpSessionVersion,
  getUserById,
  getUserByUsername,
  recordLoginAttempt,
  setPassword,
} from "../repository/users";

const mockSignIn = vi.mocked(signIn);
const mockSignOut = vi.mocked(signOut);
const mockGetClientIp = vi.mocked(getClientIp);
const mockGetSession = vi.mocked(authProvider.getSession);
const mockRequireSession = vi.mocked(authProvider.requireSession);
const mockGetUserById = vi.mocked(getUserById);
const mockGetUser = vi.mocked(getUserByUsername);
const mockSetPassword = vi.mocked(setPassword);
const mockBumpSessionVersion = vi.mocked(bumpSessionVersion);
const mockAuditLogout = vi.mocked(auditLogout);
const mockAuditChangePasswordFailed = vi.mocked(auditChangePasswordFailed);
const mockRecordLoginAttempt = vi.mocked(recordLoginAttempt);
const mockVerify = vi.mocked(verifyPassword);
const mockDeactivateByUser = vi.mocked(deactivateAlertSubscriptionsByUser);

const session = { userId: 7, username: "pm", role: "User" as const };

const user: CredentialsRow = {
  UserId: 7,
  Username: "pm",
  PasswordHash: "$argon2id$stub",
  DisplayName: "PM",
  Email: null,
  RoleId: 2,
  RoleName: "User",
  IsActive: true,
  MustChangePassword: false,
  FailedLoginCount: 0,
  LockedUntilUtc: null,
  SessionVersion: 1,
  CreatedAtUtc: new Date(),
  UpdatedAtUtc: null,
  RowVer: 1,
};

function loginForm(username = "pm", password = "current-secret-phrase"): FormData {
  const fd = new FormData();
  fd.set("username", username);
  fd.set("password", password);
  return fd;
}

const NEW_PASSWORD = "unusual-tulip-cadence-42";

function changeForm(
  currentPassword = "current-secret-phrase",
  newPassword = NEW_PASSWORD,
  confirmPassword = newPassword,
): FormData {
  const fd = new FormData();
  fd.set("currentPassword", currentPassword);
  fd.set("newPassword", newPassword);
  fd.set("confirmPassword", confirmPassword);
  return fd;
}

describe("loginAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("invalid form: same generic message as a wrong password, signIn never called", async () => {
    const fd = new FormData();
    fd.set("username", "pm"); // password missing
    const result = await loginAction(null, fd);
    expect(result).toEqual({
      ok: false,
      error: { code: "VALIDATION", message: messages.auth.loginFailed },
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it("AuthError from signIn: ONE generic failure message (no enumeration)", async () => {
    mockSignIn.mockRejectedValue(new AuthError("CredentialsSignin"));
    const result = await loginAction(null, loginForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.auth.loginFailed },
    });
  });

  it("a database that can't be reached is named, not called a wrong password", async () => {
    mockSignIn.mockRejectedValue(
      new AuthError("CallbackRouteError", { cause: { err: new DatabaseUnavailableError() } }),
    );
    const result = await loginAction(null, loginForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: messages.auth.databaseUnavailable },
    });
  });

  it("any other failure inside authorize keeps the generic message", async () => {
    mockSignIn.mockRejectedValue(
      new AuthError("CallbackRouteError", {
        cause: { err: new AppError("INTERNAL", "Database operation failed") },
      }),
    );
    const result = await loginAction(null, loginForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.auth.loginFailed },
    });
  });

  it("NEXT_REDIRECT (success path) is rethrown for Next to handle", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockSignIn.mockRejectedValue(redirect);
    await expect(loginAction(null, loginForm())).rejects.toBe(redirect);
    expect(mockSignIn).toHaveBeenCalledWith("credentials", {
      username: "pm",
      password: "current-secret-phrase",
      redirectTo: "/",
    });
  });

  it("signIn resolving without a redirect falls back to INTERNAL", async () => {
    mockSignIn.mockResolvedValue(undefined as never);
    const result = await loginAction(null, loginForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.INTERNAL },
    });
  });
});

describe("logoutAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetClientIp.mockResolvedValue(null);
    mockDeactivateByUser.mockResolvedValue(undefined);
    mockBumpSessionVersion.mockResolvedValue(undefined);
    mockAuditLogout.mockResolvedValue(undefined);
    mockSignOut.mockResolvedValue(undefined as never);
  });

  it("retires push subscriptions, bumps SessionVersion, audits the logout, then signs out (incl. mustChangePassword)", async () => {
    mockGetSession.mockResolvedValue(session);
    await logoutAction();
    expect(mockGetSession).toHaveBeenCalledWith({ allowMustChangePassword: true });
    expect(mockDeactivateByUser).toHaveBeenCalledWith(7, 7);
    expect(mockBumpSessionVersion).toHaveBeenCalledWith(7, 7, null);
    expect(mockAuditLogout).toHaveBeenCalledWith(7, null);
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" });
  });

  it("without a session: no cleanup, no audit row, still signs out", async () => {
    mockGetSession.mockResolvedValue(null);
    await logoutAction();
    expect(mockDeactivateByUser).not.toHaveBeenCalled();
    expect(mockBumpSessionVersion).not.toHaveBeenCalled();
    expect(mockAuditLogout).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" });
  });

  it("getSession DB failure: cleanup is skipped but signOut still executes", async () => {
    mockGetSession.mockRejectedValue(new Error("DB connection refused"));
    await logoutAction();
    expect(mockDeactivateByUser).not.toHaveBeenCalled();
    expect(mockBumpSessionVersion).not.toHaveBeenCalled();
    expect(mockAuditLogout).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" });
  });

  it("deactivateByUser DB failure: still bumps SessionVersion, audits logout, and signs out", async () => {
    mockGetSession.mockResolvedValue(session);
    mockDeactivateByUser.mockRejectedValue(new Error("DB timeout"));
    await logoutAction();
    expect(mockDeactivateByUser).toHaveBeenCalledWith(7, 7);
    expect(mockBumpSessionVersion).toHaveBeenCalledWith(7, 7, null);
    expect(mockAuditLogout).toHaveBeenCalledWith(7, null);
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" });
  });

  it("auditLogout DB failure: audit throws but signOut still executes", async () => {
    mockGetSession.mockResolvedValue(session);
    mockAuditLogout.mockRejectedValue(new Error("DB timeout"));
    await logoutAction();
    expect(mockDeactivateByUser).toHaveBeenCalledWith(7, 7);
    expect(mockBumpSessionVersion).toHaveBeenCalledWith(7, 7, null);
    expect(mockAuditLogout).toHaveBeenCalledWith(7, null);
    expect(mockSignOut).toHaveBeenCalledWith({ redirectTo: "/login" });
  });
});

describe("changePasswordAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimits();
    resetReauthHandoffs();
    mockGetClientIp.mockResolvedValue(null);
    mockRequireSession.mockResolvedValue(session);
    mockGetUserById.mockResolvedValue({ ...user });
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    mockRecordLoginAttempt.mockResolvedValue({ FailedLoginCount: 0, LockedUntilUtc: null });
    mockAuditChangePasswordFailed.mockResolvedValue(undefined);
    mockDeactivateByUser.mockResolvedValue(undefined);
    mockSetPassword.mockResolvedValue(undefined);
    mockSignOut.mockResolvedValue(undefined as never);
  });

  it("a database that is not answering is reported as that, not as signed out", async () => {
    mockRequireSession.mockRejectedValue(new DatabaseUnavailableError());
    const result = await changePasswordAction(null, changeForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.databaseUnavailable },
    });
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("a database that is too slow to answer is reported as that, not as signed out", async () => {
    mockRequireSession.mockRejectedValue(new DatabaseTimeoutError());
    const result = await changePasswordAction(null, changeForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.databaseTimeout },
    });
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("no session: UNAUTHENTICATED", async () => {
    mockRequireSession.mockRejectedValue(new Error("no session"));
    const result = await changePasswordAction(null, changeForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
    });
    expect(mockRequireSession).toHaveBeenCalledWith({ allowMustChangePassword: true });
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("rejects non-FormData payloads cleanly", async () => {
    const result = await changePasswordAction(null, null as unknown as FormData);
    expect(result).toEqual({
      ok: false,
      error: { code: "VALIDATION", message: messages.errors.VALIDATION },
    });
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("rate limits excessive per-user password changes before verifying password", async () => {
    mockVerify.mockResolvedValue(false);
    for (let i = 0; i < 5; i++) {
      await changePasswordAction(null, changeForm());
    }
    mockVerify.mockClear();
    const blocked = await changePasswordAction(null, changeForm());
    expect(blocked).toEqual({
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    });
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("deactivated user is rejected with constant-time verify and signOut", async () => {
    mockGetUserById.mockResolvedValue({ ...user, IsActive: false });
    const result = await changePasswordAction(null, changeForm());
    expect(mockVerify).toHaveBeenCalledWith(UNKNOWN_USER_HASH, "current-secret-phrase");
    expect(mockSignOut).toHaveBeenCalledWith({ redirect: false });
    expect(result).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
    });
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("locked user returns RATE_LIMITED and audits failure", async () => {
    mockGetUser.mockResolvedValue({ ...user, LockedUntilUtc: new Date(Date.now() + 60_000) });
    const result = await changePasswordAction(null, changeForm());
    expect(mockVerify).toHaveBeenCalledWith(UNKNOWN_USER_HASH, "current-secret-phrase");
    expect(mockAuditChangePasswordFailed).toHaveBeenCalledWith(7, null, "locked");
    expect(result).toEqual({
      ok: false,
      error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
    });
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("mismatched confirmation: VALIDATION with a field error", async () => {
    const result = await changePasswordAction(
      null,
      changeForm("current-secret-phrase", NEW_PASSWORD, "something-else-entirely"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("VALIDATION");
    expect(result.error.fieldErrors?.confirmPassword).toEqual(["Passwords do not match"]);
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("wrong current password: generic field error, increments lockout and audits", async () => {
    mockVerify.mockResolvedValue(false);
    const result = await changePasswordAction(null, changeForm());
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.fieldErrors?.currentPassword).toEqual([messages.auth.currentPasswordWrong]);
    expect(mockRecordLoginAttempt).toHaveBeenCalledWith(7, false, null);
    expect(mockAuditChangePasswordFailed).toHaveBeenCalledWith(7, null, "wrong_current_password");
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("unknown user row: same generic field error (no enumeration)", async () => {
    mockGetUser.mockResolvedValue(null);
    const result = await changePasswordAction(null, changeForm());
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.fieldErrors?.currentPassword).toEqual([messages.auth.currentPasswordWrong]);
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it.each([
    [
      "inactive account dummy verify",
      () => mockGetUserById.mockResolvedValue({ ...user, IsActive: false }),
    ],
    [
      "NOT_FOUND dummy verify",
      () => mockGetUserById.mockRejectedValue(new AppError("NOT_FOUND", "missing")),
    ],
    ["missing user row dummy verify", () => mockGetUser.mockResolvedValue(null)],
    [
      "locked user dummy verify",
      () =>
        mockGetUser.mockResolvedValue({ ...user, LockedUntilUtc: new Date(Date.now() + 60_000) }),
    ],
    ["primary password verify", () => {}],
  ])(
    "returns RATE_LIMITED instead of throwing when Argon2id saturates on %s",
    async (_label, setupCase) => {
      setupCase();
      mockVerify.mockRejectedValue(
        new AppError("RATE_LIMITED", "Too many authentication requests"),
      );
      const result = await changePasswordAction(null, changeForm());
      expect(result).toEqual({
        ok: false,
        error: { code: "RATE_LIMITED", message: messages.errors.RATE_LIMITED },
      });
      expect(mockSetPassword).not.toHaveBeenCalled();
    },
  );

  it("rejects reusing current password or embedding account name", async () => {
    const same = await changePasswordAction(
      null,
      changeForm("current-passphrase-1", "current-passphrase-1"),
    );
    expect(same.ok).toBe(false);
    if (same.ok) throw new Error("unreachable");
    expect(same.error.fieldErrors?.newPassword).toEqual([messages.auth.newPasswordSame]);

    mockGetUserById.mockResolvedValue({ ...user, Username: "alice.pm", DisplayName: "Alice" });
    mockGetUser.mockResolvedValue({ ...user, Username: "alice.pm", DisplayName: "Alice" });
    const withUser = await changePasswordAction(
      null,
      changeForm("current-passphrase-1", "alice-apple-apple-1"),
    );
    expect(withUser.ok).toBe(false);
    if (withUser.ok) throw new Error("unreachable");
    expect(withUser.error.fieldErrors?.newPassword).toEqual([messages.auth.passwordContainsName]);
    expect(mockSetPassword).not.toHaveBeenCalled();
  });

  it("success: sets password, retires push subs, passes reauthToken, and re-signs in (redirect rethrown)", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockSignIn.mockRejectedValue(redirect);
    await expect(changePasswordAction(null, changeForm())).rejects.toBe(redirect);
    expect(mockSetPassword).toHaveBeenCalledWith(7, NEW_PASSWORD, 7, false, null);
    expect(mockDeactivateByUser).toHaveBeenCalledWith(7, 7);
    expect(mockSignIn).toHaveBeenCalledWith("credentials", {
      username: "pm",
      password: NEW_PASSWORD,
      reauthToken: expect.any(String),
      redirectTo: "/",
    });
  });

  it("password changed but re-login failed: retires push subs, signOut clears cookie, returns UNAUTHENTICATED", async () => {
    mockSignIn.mockRejectedValue(new AuthError("CredentialsSignin"));
    const result = await changePasswordAction(null, changeForm());
    expect(mockSetPassword).toHaveBeenCalledWith(7, NEW_PASSWORD, 7, false, null);
    expect(mockDeactivateByUser).toHaveBeenCalledWith(7, 7);
    expect(mockSignOut).toHaveBeenCalledWith({ redirect: false });
    expect(result).toEqual({
      ok: false,
      error: { code: "UNAUTHENTICATED", message: messages.errors.UNAUTHENTICATED },
    });
  });

  it("signIn resolving without a redirect falls back to INTERNAL", async () => {
    mockSignIn.mockResolvedValue(undefined as never);
    const result = await changePasswordAction(null, changeForm());
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: messages.errors.INTERNAL },
    });
  });
});

describe("setIdleTimeoutAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockRequireSession.mockResolvedValue(session);
    mockGetClientIp.mockResolvedValue(null);
  });

  it("saves the time for the signed-in user only, then refreshes the session cookie", async () => {
    const result = await setIdleTimeoutAction({ idleTimeoutMinutes: 30, userId: 99 });
    expect(result).toEqual({ ok: true, data: { idleTimeoutMinutes: 30 } });
    expect(vi.mocked(setIdleTimeout)).toHaveBeenCalledWith(7, 30, null);
    expect(vi.mocked(updateSession)).toHaveBeenCalledTimes(1);
  });

  it("accepts Never", async () => {
    const result = await setIdleTimeoutAction({ idleTimeoutMinutes: 0 });
    expect(result.ok).toBe(true);
    expect(vi.mocked(setIdleTimeout)).toHaveBeenCalledWith(7, 0, null);
  });

  it("refuses a time that is not offered, and never turns an empty value into Never", async () => {
    for (const idleTimeoutMinutes of [3, 45, 1441, "0", "", null, undefined]) {
      const result = await setIdleTimeoutAction({ idleTimeoutMinutes });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("VALIDATION");
    }
    expect(vi.mocked(setIdleTimeout)).not.toHaveBeenCalled();
    expect(vi.mocked(updateSession)).not.toHaveBeenCalled();
  });

  it("asks a signed-out caller to sign in", async () => {
    mockRequireSession.mockRejectedValue(new AppError("UNAUTHENTICATED", "Sign in to continue"));
    const result = await setIdleTimeoutAction({ idleTimeoutMinutes: 30 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("UNAUTHENTICATED");
    expect(vi.mocked(setIdleTimeout)).not.toHaveBeenCalled();
  });
});
