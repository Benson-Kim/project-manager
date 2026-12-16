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
  auditLoginRateLimited: vi.fn(),
  auditUnknownUsernameLoginFailure: vi.fn(),
  getUserByUsername: vi.fn(),
  recordIpLoginAttempt: vi.fn(),
  recordLoginAttempt: vi.fn(),
}));
const mockLogRefusal = vi.fn();
vi.mock("@/lib/refusal-log", () => ({
  logRefusal: (...args: unknown[]) => mockLogRefusal(...args),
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
  auditLoginRateLimited,
  auditUnknownUsernameLoginFailure,
  getUserByUsername,
  recordIpLoginAttempt,
  recordLoginAttempt,
} from "@/modules/auth/repository/users";
import { AppError, DatabaseTimeoutError, DatabaseUnavailableError } from "@/lib/errors";
import { getEnv } from "@/lib/env";
import { resetRateLimits } from "@/lib/rate-limit";
import {
  authorizeCredentials,
  getTrustedIp,
  KNOWN_IP_LOGIN_LIMIT,
  resetRateLimitAuditThrottle,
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
const mockAuditRateLimited = vi.mocked(auditLoginRateLimited);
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

  it("single proxy, single XFF entry: proxy-appended client IP is at addrs.length - 1", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), 1)).toBe("10.0.0.1");
  });

  it("single proxy, two XFF entries: selects the proxy-appended rightmost entry and ignores spoofed left", () => {
    const headers = new Headers({ "x-forwarded-for": "10.0.0.1, 10.0.0.2" });
    expect(getTrustedIp(headers, 1)).toBe("10.0.0.2");
  });

  it("two proxies, three XFF entries: selects addrs[addrs.length - 2] before outer proxy hop", () => {
    // Chain: client(1.2.3.4) -> proxy1(adds 10.0.0.1) -> proxy2(adds 10.0.0.2)
    // With N=2: addrs[3 - 2] = addrs[1] = "10.0.0.1".
    const headers = new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1, 10.0.0.2" });
    expect(getTrustedIp(headers, 2)).toBe("10.0.0.1");
  });

  it("returns unknown when the chain is shorter than trustedProxyCount", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), 2)).toBe("unknown");
  });

  it("returns unknown for negative trustedProxyCount", () => {
    expect(getTrustedIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), -1)).toBe("unknown");
  });
});

describe("authorizeCredentials (issue #4 required cases)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimits();
    resetRateLimitAuditThrottle();
    process.env.AUTH_SECRET = "0".repeat(32);
    mockGetEnv.mockReturnValue({ TRUSTED_PROXY_COUNT: 1 } as ReturnType<typeof getEnv>);
    mockIpAttempt.mockResolvedValue({ Allowed: true, AttemptCount: 1, RetryAfterSeconds: 0 });
    mockUserAttempt.mockResolvedValue({ FailedLoginCount: 0, LockedUntilUtc: null });
    mockAuditLocked.mockResolvedValue(undefined);
    mockAuditRateLimited.mockResolvedValue(undefined);
    mockAuditUnknown.mockResolvedValue(undefined);
    storedIdleTimeout = () => Promise.resolve({ dueSoonDays: 2, idleTimeoutMinutes: 30 });
  });

  // Trusted reverse proxy (N=1) appended 10.0.0.1 from the real TCP peer.
  const proxyRequest = {
    headers: new Headers({ "x-forwarded-for": "10.0.0.1" }),
  };

  it("success: falls back to the default idle time when the preference cannot be read", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    storedIdleTimeout = () => Promise.reject(new Error("db down"));
    const result = await authorizeCredentials(credentials, proxyRequest);
    expect(result?.appToken.idleTimeoutMinutes).toBe(480);
  });

  it("propagates database outages when reading user preferences during sign-in (AUD-ARCH-H2)", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    storedIdleTimeout = () => Promise.reject(new DatabaseUnavailableError());
    await expect(authorizeCredentials(credentials, proxyRequest)).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    );

    storedIdleTimeout = () => Promise.reject(new DatabaseTimeoutError());
    await expect(authorizeCredentials(credentials, proxyRequest)).rejects.toBeInstanceOf(
      DatabaseTimeoutError,
    );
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

  it("rate limited IP: null before lookup or verification, logs refusal and throttles LoginRateLimited audit", async () => {
    mockIpAttempt.mockResolvedValue({ Allowed: false, AttemptCount: 6, RetryAfterSeconds: 30 });
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockLogRefusal).toHaveBeenCalledWith("auth-login", "ip-rate-limited");
    expect(mockAuditRateLimited).toHaveBeenCalledTimes(1);
    expect(mockAuditRateLimited).toHaveBeenCalledWith("10.0.0.1");

    // Second refusal within 60s for same IP does not flood AuditLog.
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockAuditRateLimited).toHaveBeenCalledTimes(1);
  });

  it("logs unexpected-xff anomaly when TRUSTED_PROXY_COUNT=0 receives XFF", async () => {
    mockGetEnv.mockReturnValue({ TRUSTED_PROXY_COUNT: 0 } as ReturnType<typeof getEnv>);
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    await authorizeCredentials(credentials, {
      headers: new Headers({ "x-forwarded-for": "1.2.3.4" }),
    });
    expect(mockLogRefusal).toHaveBeenCalledWith("auth-login", "unexpected-xff");
  });

  it("unknown IP enforces composite per-username sliding limit before hitting SQL", async () => {
    const prevAuthLimit = process.env.RATE_LIMIT_AUTH_PER_MINUTE;
    process.env.RATE_LIMIT_AUTH_PER_MINUTE = "5";
    try {
      mockGetEnv.mockReturnValue({ TRUSTED_PROXY_COUNT: 0 } as ReturnType<typeof getEnv>);
      mockGetUser.mockResolvedValue(user);
      mockVerify.mockResolvedValue(false);

      for (let i = 0; i < 5; i++) {
        await authorizeCredentials(credentials, { headers: new Headers() });
      }
      mockIpAttempt.mockClear();

      const blocked = await authorizeCredentials(credentials, { headers: new Headers() });
      expect(blocked).toBeNull();
      expect(mockIpAttempt).not.toHaveBeenCalled();
      expect(mockLogRefusal).toHaveBeenCalledWith("auth-login", "unknown-ip-username-rate-limited");
    } finally {
      if (prevAuthLimit === undefined) delete process.env.RATE_LIMIT_AUTH_PER_MINUTE;
      else process.env.RATE_LIMIT_AUTH_PER_MINUTE = prevAuthLimit;
    }
  });

  it("handles Argon2id concurrency semaphore overload gracefully by returning null", async () => {
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockRejectedValue(
      new AppError("RATE_LIMITED", "Too many concurrent password verifications"),
    );
    expect(await authorizeCredentials(credentials, proxyRequest)).toBeNull();
    expect(mockLogRefusal).toHaveBeenCalledWith("auth-argon2", "overloaded");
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

  it("ignores client-injected XFF prefix and uses proxy-appended IP (N=1)", async () => {
    // Attacker sends XFF: "evil.1.2.3"; single proxy appends "10.0.0.99".
    // Resulting header: "evil.1.2.3, 10.0.0.99".
    // With N=1: addrs[2 - 1] = "10.0.0.99" (the proxy-appended peer address).
    mockGetUser.mockResolvedValue(user);
    mockVerify.mockResolvedValue(true);
    const spoofed = {
      headers: new Headers({ "x-forwarded-for": "evil.1.2.3, 10.0.0.99" }),
    };
    await authorizeCredentials(credentials, spoofed);
    expect(mockIpAttempt).toHaveBeenCalledWith("10.0.0.99", KNOWN_IP_LOGIN_LIMIT);
    expect(mockUserAttempt).toHaveBeenCalledWith(7, true, "10.0.0.99");
  });
});
