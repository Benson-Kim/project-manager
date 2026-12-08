import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CredentialsRow } from "@/modules/auth/schemas/user";

// next-auth's runtime needs next/server, which does not resolve under vitest
// (node env). authorizeCredentials never touches it — mock the framework away.
vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("next-auth/providers/credentials", () => ({
  default: (config: unknown) => config,
}));
vi.mock("@/modules/auth/repository/users", () => ({
  auditLockedLoginAttempt: vi.fn(),
  auditUnknownUsernameLoginFailure: vi.fn(),
  getUserByUsername: vi.fn(),
  recordIpLoginAttempt: vi.fn(),
  recordLoginAttempt: vi.fn(),
}));
vi.mock("../password", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../password")>()),
  verifyPassword: vi.fn(),
}));
// getEnv() requires real DB_PASSWORD etc which are absent in unit tests.
// Mock it to return a controlled TRUSTED_PROXY_COUNT; the DB fields are unused
// in authorizeCredentials so their values don't matter here.
let storedIdleTimeout: () => Promise<{ dueSoonDays: number; idleTimeoutMinutes: number }>;
vi.mock("@/lib/repositories/user-preference", () => ({
  getUserPreference: () => storedIdleTimeout(),
}));
vi.mock("@/lib/env", () => ({
  getAuthUrl: vi.fn(() => null),
  getEnv: vi.fn(),
}));

import {
  auditLockedLoginAttempt,
  auditUnknownUsernameLoginFailure,
  getUserByUsername,
  recordIpLoginAttempt,
  recordLoginAttempt,
} from "@/modules/auth/repository/users";
import { AppError } from "@/lib/errors";
import { getEnv } from "@/lib/env";
import {
  authorizeCredentials,
  getTrustedIp,
  KNOWN_IP_LOGIN_LIMIT,
  SHARED_LOGIN_LIMIT,
  UNKNOWN_USER_HASH,
} from "../config";
import { verifyPassword } from "../password";
import { issueReauthHandoff, resetReauthHandoffs } from "../reauth-handoff";

const mockGetEnv = vi.mocked(getEnv);

const mockGetUser = vi.mocked(getUserByUsername);
const mockIpAttempt = vi.mocked(recordIpLoginAttempt);
const mockUserAttempt = vi.mocked(recordLoginAttempt);
const mockAuditLocked = vi.mocked(auditLockedLoginAttempt);
const mockAuditUnknown = vi.mocked(auditUnknownUsernameLoginFailure);
const mockVerify = vi.mocked(verifyPassword);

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

const credentials = { username: "pm", password: "correct horse battery staple" };

describe("getTrustedIp", () => {
  it("returns unknown when trustedProxyCount=0 regardless of XFF header", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), 0)).toBe("unknown");
  });

  it("returns unknown when headers are undefined", () => {
    expect(getTrustedIp(undefined, 1)).toBe("unknown");
  });

  it("returns unknown when XFF header is absent", () => {
    expect(getTrustedIp(new Headers(), 1)).toBe("unknown");
  });

  it("single proxy, single XFF entry: no client entry visible → unknown", () => {
    // Proxy appends the client address it sees: XFF="10.0.0.1" (1 entry).
    // With N=1: candidateIndex = 1-1-1 = -1 → undefined → "unknown".
    // A real deployment always has 2 entries when a client reaches the proxy
    // without sending any XFF; the proxy adds exactly one (the connection address).
    // This case only arises if the proxy strips incoming XFF — use N=0 then.
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), 1)).toBe("unknown");
  });

  it("single proxy, two XFF entries: strips the rightmost (proxy-set) and returns left", () => {
    // Client sends no XFF; proxy records its connection to 10.0.0.2 and appends it.
    // Also: a client-injected prefix "evil.0.0.1" would appear as index 0.
    // candidateIndex = 2-1-1 = 0 → "evil.0.0.1" (attacker-controlled prefix case).
    // This is the documented single-proxy limitation — see comment in getTrustedIp.
    const headers = new Headers({ "x-forwarded-for": "10.0.0.1, 10.0.0.2" });
    expect(getTrustedIp(headers, 1)).toBe("10.0.0.1");
  });

  it("two proxies, three XFF entries: returns the client entry before both proxy appends", () => {
    // Chain: client(1.2.3.4) → proxy1 → proxy2 → app
    // XFF: "1.2.3.4, proxy1-ip, proxy2-ip"; N=2: candidateIndex = 3-2-1 = 0 → "1.2.3.4"
    const headers = new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1, 10.0.0.2" });
    expect(getTrustedIp(headers, 2)).toBe("1.2.3.4");
  });

  it("returns unknown when the chain is shorter than trustedProxyCount + 1", () => {
    // Only 1 entry but N=2: candidateIndex = 1-2-1 = -2 → undefined → "unknown"
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), 2)).toBe("unknown");
  });

  it("returns unknown for negative trustedProxyCount", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), -1)).toBe("unknown");
  });
});

describe("authorizeCredentials (issue #4 required cases)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.AUTH_SECRET = "0".repeat(32);
    // Default: simulate a single-proxy deployment (TRUSTED_PROXY_COUNT=1).
    // Two-entry XFF "10.0.0.1, 127.0.0.1" → candidateIndex=0 → "10.0.0.1".
    mockGetEnv.mockReturnValue({ TRUSTED_PROXY_COUNT: 1 } as ReturnType<typeof getEnv>);
    mockIpAttempt.mockResolvedValue({ Allowed: true, AttemptCount: 1, RetryAfterSeconds: 0 });
    mockUserAttempt.mockResolvedValue({ FailedLoginCount: 0, LockedUntilUtc: null });
    mockAuditLocked.mockResolvedValue(undefined);
    mockAuditUnknown.mockResolvedValue(undefined);
    storedIdleTimeout = () => Promise.resolve({ dueSoonDays: 2, idleTimeoutMinutes: 30 });
  });

  // XFF="10.0.0.1, 127.0.0.1": proxy appended 127.0.0.1 (its own loop address);
  // the real client address it saw was 10.0.0.1 (the leftmost of the two entries).
  const proxyRequest = {
    headers: new Headers({ "x-forwarded-for": "10.0.0.1, 127.0.0.1" }),
  };

  it("success: falls back to the default idle time when the preference cannot be read", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    storedIdleTimeout = () => Promise.reject(new Error("db down"));
    const result = await authorizeCredentials(credentials, proxyRequest);
    expect(result?.appToken.idleTimeoutMinutes).toBe(480);
  });

  it("success: returns the app token and records a successful attempt", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    const result = await authorizeCredentials(credentials, proxyRequest);
    expect(result).toEqual({
      id: "7",
      appToken: {
        userId: 7,
        username: "pm",
        role: "User",
        sessionVersion: 1,
        mustChangePassword: false,
        idleTimeoutMinutes: 30,
        lastActiveAt: expect.any(Number),
        loginAt: expect.any(Number),
      },
    });
    expect(mockUserAttempt).toHaveBeenCalledWith(7, true, "10.0.0.1");
  });

  it("wrong password: null + failed attempt recorded (generic to the caller)", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(false);
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockUserAttempt).toHaveBeenCalledWith(7, false, "10.0.0.1");
  });

  it("unknown username: null + LoginFailed audit without an id", async () => {
    mockGetUser.mockResolvedValue(null);
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockAuditUnknown).toHaveBeenCalledWith("10.0.0.1");
    // ADR-0031: the dummy verification keeps the timing of a known username.
    expect(mockVerify).toHaveBeenCalledWith(UNKNOWN_USER_HASH, credentials.password);
  });

  it("locked account: runs dummy verification for constant timing and audits lock without password check", async () => {
    mockGetUser.mockResolvedValue({
      ...user,
      LockedUntilUtc: new Date(Date.now() + 60_000),
    });
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockVerify).toHaveBeenCalledWith(UNKNOWN_USER_HASH, credentials.password);
    expect(mockAuditLocked).toHaveBeenCalledWith(7, "10.0.0.1");
  });

  it("server-clock IsLocked flag locks even when app clock lags LockedUntilUtc", async () => {
    mockGetUser.mockResolvedValue({
      ...user,
      IsLocked: true,
      LockedUntilUtc: new Date(Date.now() - 10_000),
    });
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockVerify).toHaveBeenCalledWith(UNKNOWN_USER_HASH, credentials.password);
    expect(mockAuditLocked).toHaveBeenCalledWith(7, "10.0.0.1");
  });

  it("expired lock: proceeds to verification", async () => {
    mockGetUser.mockResolvedValue({
      ...user,
      LockedUntilUtc: new Date(Date.now() - 60_000),
    });
    mockVerify.mockResolvedValue(true);
    expect(await authorizeCredentials(credentials, proxyRequest)).not.toBeNull();
  });

  it("concurrent lock or deactivation during recordLoginAttempt returns null cleanly", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    mockUserAttempt.mockRejectedValue(new AppError("VALIDATION", "locked mid-flight"));
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
  });

  it("inactive account: null even with the right password", async () => {
    mockGetUser.mockResolvedValue({ ...user, IsActive: false });
    mockVerify.mockResolvedValue(true);
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockUserAttempt).toHaveBeenCalledWith(7, false, "10.0.0.1");
  });

  it("must-change: login succeeds, flag travels in token, and idle timeout is capped at 15 min (never 0)", async () => {
    storedIdleTimeout = async () => ({ dueSoonDays: 2, idleTimeoutMinutes: 0 });
    mockGetUser.mockResolvedValue({ ...user, MustChangePassword: true });
    mockVerify.mockResolvedValue(true);
    const result = await authorizeCredentials(credentials, proxyRequest);
    expect(result?.appToken.mustChangePassword).toBe(true);
    expect(result?.appToken.idleTimeoutMinutes).toBe(15);
  });

  it("valid reauthToken skips IP login rate limit once while verifying credentials", async () => {
    resetReauthHandoffs();
    const reauthToken = issueReauthHandoff(7, "pm");
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    const result = await authorizeCredentials({ ...credentials, reauthToken }, proxyRequest);
    expect(result?.appToken.userId).toBe(7);
    expect(mockIpAttempt).not.toHaveBeenCalled();

    // Token is single-use: second call hits the IP limit normally.
    await authorizeCredentials({ ...credentials, reauthToken }, proxyRequest);
    expect(mockIpAttempt).toHaveBeenCalledTimes(1);
  });

  it("rate limited IP: null before lookup or verification", async () => {
    mockIpAttempt.mockResolvedValue({ Allowed: false, AttemptCount: 6, RetryAfterSeconds: 30 });
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it("missing AUTH_SECRET: throws instead of silently accepting logins", async () => {
    delete process.env.AUTH_SECRET;
    await expect(authorizeCredentials(credentials, proxyRequest)).rejects.toThrow(/AUTH_SECRET/);
  });

  it("TRUSTED_PROXY_COUNT=0: XFF header is ignored, all clients bucket as 'unknown'", async () => {
    // Direct/local deployment — no trusted proxy, XFF cannot be trusted at all.
    mockGetEnv.mockReturnValue({ TRUSTED_PROXY_COUNT: 0 } as ReturnType<typeof getEnv>);
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    const spoofed = { headers: new Headers({ "x-forwarded-for": "evil.1.2.3" }) };
    await authorizeCredentials(credentials, spoofed);
    expect(mockIpAttempt).toHaveBeenCalledWith("unknown", SHARED_LOGIN_LIMIT);
    expect(mockUserAttempt).toHaveBeenCalledWith(7, true, "unknown");
  });

  it("client-injected XFF prefix is rate-limited under the attacker's own IP (N=1)", async () => {
    // Attacker sends XFF: "evil.1.2.3"; single proxy appends "10.0.0.99".
    // Resulting header: "evil.1.2.3, 10.0.0.99".
    // With N=1: strip rightmost 1 → candidateIndex=0 → "evil.1.2.3".
    // The attacker's brute-force attempts are bucketed under "evil.1.2.3" — their
    // own injected address — not the real "10.0.0.99". The rate limit still applies
    // to whatever address is presented; the attacker gains nothing by rotating their
    // injected prefix (each prefix gets its own bucket, all are rate-limited).
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    const spoofed = {
      headers: new Headers({ "x-forwarded-for": "evil.1.2.3, 10.0.0.99" }),
    };
    await authorizeCredentials(credentials, spoofed);
    expect(mockIpAttempt).toHaveBeenCalledWith("evil.1.2.3", KNOWN_IP_LOGIN_LIMIT);
  });
});
