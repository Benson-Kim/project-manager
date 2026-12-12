import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saveCalendarConnection = vi.hoisted(() => vi.fn());
vi.mock("../repository/calendar-connection", () => ({ saveCalendarConnection }));

const exchangeCode = vi.hoisted(() => vi.fn());
vi.mock("../two-way/oauth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../two-way/oauth-client")>()),
  exchangeCode,
}));

const accountEmail = vi.hoisted(() => vi.fn());
vi.mock("../two-way/account-email", () => ({ accountEmail }));

vi.mock("../two-way/person-time-zone", () => ({
  personTimeZone: () => Promise.resolve("Asia/Kathmandu"),
}));

import { finishCalendarConnect } from "../finish-connect";
import { calendarSyncRuntime } from "../sync-runtime";
import { OAuthError } from "../two-way/oauth-client";
import { PENDING_TTL_MS, sealPending } from "../two-way/pending-authorization";

const NOW = Date.UTC(2026, 11, 11, 9, 0, 0);
const REDIRECT = "https://pm.example.com/api/calendar-sync/callback";
const fetchImpl = vi.fn();

let state: string;
let verifier: string;
let refresh: string;

function configure({ key = true, google = true } = {}) {
  vi.stubEnv("CALENDAR_TOKEN_KEY", key ? randomBytes(32).toString("base64") : "");
  vi.stubEnv("AUTH_URL", "https://pm.example.com");
  vi.stubEnv("CALENDAR_LOOPBACK_PORT", "");
  vi.stubEnv("CALENDAR_GOOGLE_CLIENT_ID", google ? "google-client" : "");
  vi.stubEnv("CALENDAR_MICROSOFT_CLIENT_ID", "microsoft-client");
}

function cookieFor(userId = 3, overrides: { expiresAt?: number } = {}) {
  const { cipher } = calendarSyncRuntime();
  return sealPending(cipher!, userId, {
    provider: "google",
    state,
    verifier,
    redirectUri: REDIRECT,
    expiresAt: overrides.expiresAt ?? NOW + PENDING_TTL_MS,
  });
}

function finish(returned: Partial<Parameters<typeof finishCalendarConnect>[1]> = {}) {
  return finishCalendarConnect(
    3,
    { cookie: cookieFor(), state, code: "returned-code", error: null, ...returned },
    { fetch: fetchImpl, now: NOW },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  configure();
  state = randomBytes(16).toString("base64url");
  verifier = randomBytes(32).toString("base64url");
  refresh = randomBytes(24).toString("base64url");
  exchangeCode.mockResolvedValue({
    accessToken: randomBytes(16).toString("base64url"),
    refreshToken: refresh,
    expiresInSeconds: 3600,
  });
  accountEmail.mockResolvedValue("pat@example.com");
  saveCalendarConnection.mockResolvedValue({ calendarConnectionId: 9 });
});

describe("finishing a calendar sign-in", () => {
  it("exchanges the code with the verifier and address the sign-in started with, then stores the sealed grant", async () => {
    await expect(finish()).resolves.toBe("connected");

    expect(exchangeCode).toHaveBeenCalledWith(
      fetchImpl,
      "google",
      { clientId: "google-client", clientSecret: null },
      { code: "returned-code", verifier, redirectUri: REDIRECT },
    );
    expect(accountEmail).toHaveBeenCalledWith(
      fetchImpl,
      "google",
      expect.objectContaining({ clientId: "google-client" }),
      expect.objectContaining({ refreshToken: refresh }),
    );
    const [actor, saved] = saveCalendarConnection.mock.calls[0];
    expect(actor).toBe(3);
    expect(saved).toMatchObject({
      provider: "google",
      accountEmail: "pat@example.com",
      calendarId: null,
      timeZone: "Asia/Kathmandu",
    });
    expect(saved.sealedRefreshToken.toString("utf8")).not.toContain(refresh);
    const { cipher } = calendarSyncRuntime();
    expect(cipher!.open(saved.sealedRefreshToken, { userId: 3, purpose: "google" })).toBe(refresh);
  });

  it("is not set up without a token key", async () => {
    vi.stubEnv("CALENDAR_TOKEN_KEY", "");
    await expect(
      finishCalendarConnect(
        3,
        { cookie: "anything", state: "s", code: "c", error: null },
        { fetch: fetchImpl, now: NOW },
      ),
    ).resolves.toBe("not-set-up");
    expect(exchangeCode).not.toHaveBeenCalled();
  });

  it("is not set up when the provider was removed from this version after the sign-in started", async () => {
    const cookie = cookieFor();
    vi.stubEnv("CALENDAR_GOOGLE_CLIENT_ID", "");
    await expect(finish({ cookie })).resolves.toBe("not-set-up");
    expect(exchangeCode).not.toHaveBeenCalled();
  });

  it.each([
    ["no sign-in cookie", () => ({ cookie: undefined })],
    ["no state", () => ({ state: null })],
    ["another state", () => ({ state: randomBytes(16).toString("base64url") })],
    ["another person's sign-in", () => ({ cookie: cookieFor(4) })],
    ["an expired sign-in", () => ({ cookie: cookieFor(3, { expiresAt: NOW - 1 }) })],
    ["a tampered cookie", () => ({ cookie: `${cookieFor().slice(0, -4)}AAAA` })],
  ])("treats %s as expired and exchanges nothing", async (_name, returned) => {
    await expect(finish(returned())).resolves.toBe("expired");
    expect(exchangeCode).not.toHaveBeenCalled();
    expect(saveCalendarConnection).not.toHaveBeenCalled();
  });

  it("is refused when the person declined at the provider", async () => {
    await expect(finish({ error: "access_denied", code: null })).resolves.toBe("refused");
    expect(exchangeCode).not.toHaveBeenCalled();
  });

  it.each([
    ["no code", null],
    ["an overlong code", "c".repeat(4097)],
  ])("is refused with %s", async (_name, code) => {
    await expect(finish({ code })).resolves.toBe("refused");
    expect(exchangeCode).not.toHaveBeenCalled();
  });

  it("is refused when the provider grants no lasting access, and stores nothing", async () => {
    exchangeCode.mockResolvedValue({
      accessToken: randomBytes(16).toString("base64url"),
      refreshToken: null,
      expiresInSeconds: 3600,
    });
    await expect(finish()).resolves.toBe("refused");
    expect(accountEmail).not.toHaveBeenCalled();
    expect(saveCalendarConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["rejected", "refused"],
    ["unavailable", "unavailable"],
  ] as const)("maps a %s provider answer to %s", async (kind, outcome) => {
    exchangeCode.mockRejectedValue(new OAuthError(kind, "no"));
    await expect(finish()).resolves.toBe(outcome);
    expect(saveCalendarConnection).not.toHaveBeenCalled();
  });

  it("maps an unreadable account to refused", async () => {
    accountEmail.mockRejectedValue(new OAuthError("rejected", "no"));
    await expect(finish()).resolves.toBe("refused");
    expect(saveCalendarConnection).not.toHaveBeenCalled();
  });

  it("lets a storage failure through for the route to log", async () => {
    saveCalendarConnection.mockRejectedValue(new Error("database down"));
    await expect(finish()).rejects.toThrow("database down");
  });
});
