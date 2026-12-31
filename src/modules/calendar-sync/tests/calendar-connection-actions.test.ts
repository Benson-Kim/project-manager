import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

const session: Session = { userId: 3, username: "pat", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: () => Promise.resolve(session),
  },
}));

const cookieSet = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ set: cookieSet }) }));

const licence = vi.hoisted(() => ({ readOnly: false }));
vi.mock("@/lib/licence/write-check", () => ({
  refuseIfReadOnly: () => Promise.resolve(licence.readOnly),
}));

const repo = vi.hoisted(() => ({
  listMyCalendarConnections: vi.fn(),
  saveCalendarConnection: vi.fn(),
  deleteCalendarConnection: vi.fn(),
  getConnectionForSync: vi.fn(),
  findAccountCalendar: vi.fn(),
}));
vi.mock("../repository/calendar-connection", () => repo);

const syncConnection = vi.hoisted(() => vi.fn());
vi.mock("../sync-connection", () => ({ syncConnection }));

const ensureCalendar = vi.hoisted(() => vi.fn());
const icloudCalendar = vi.hoisted(() => vi.fn());
vi.mock("../two-way/icloud-calendar", () => ({ icloudCalendar }));

const revokeAtProvider = vi.hoisted(() => vi.fn());
vi.mock("../two-way/oauth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../two-way/oauth-client")>()),
  revokeAtProvider,
}));

vi.mock("../two-way/person-time-zone", () => ({
  personTimeZone: () => Promise.resolve("Africa/Nairobi"),
  reportedTimeZone: () => Promise.resolve("America/Lima"),
}));

import {
  connectIcloudAction,
  deleteCalendarConnectionAction,
  listCalendarConnectionsAction,
  startCalendarConnectAction,
  syncCalendarConnectionAction,
} from "../actions/connections";
import { resetRateLimits } from "@/lib/rate-limit";
import { holdOff, isHeld } from "../holds";
import { calendarSyncRuntime } from "../sync-runtime";
import { accountHashes } from "../two-way/account-identity";
import { CalendarError } from "../two-way/calendar-port";
import { openPending, PENDING_COOKIE } from "../two-way/pending-authorization";

const appPassword = () => "abcd-efgh-ijkl-mnop";

function configure({ clients = true }: { clients?: boolean } = {}) {
  vi.stubEnv("CALENDAR_TOKEN_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("AUTH_URL", "https://pm.example.com");
  vi.stubEnv("CALENDAR_GOOGLE_CLIENT_ID", clients ? "google-client" : "");
  vi.stubEnv("CALENDAR_MICROSOFT_CLIENT_ID", clients ? "microsoft-client" : "");
}

function stored(provider: "google" | "microsoft" | "icloud", plain: string) {
  const { cipher } = calendarSyncRuntime();
  return {
    calendarConnectionId: 7,
    userId: 3,
    provider,
    accountEmail: "pat@example.com",
    sealedRefreshToken: cipher!.seal(plain, { userId: 3, purpose: provider }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  licence.readOnly = false;
  configure();
  icloudCalendar.mockReturnValue({ ensureCalendar });
  repo.listMyCalendarConnections.mockResolvedValue([]);
  repo.findAccountCalendar.mockResolvedValue(null);
  repo.saveCalendarConnection.mockImplementation((_actor, input) =>
    Promise.resolve({
      calendarConnectionId: 9,
      provider: input.provider,
      accountEmail: input.accountEmail,
    }),
  );
});

afterEach(() => vi.unstubAllEnvs());

describe("calendar connection actions", () => {
  it("lists the person's own connections and which calendars are set up", async () => {
    repo.listMyCalendarConnections.mockResolvedValue([]);

    const result = await listCalendarConnectionsAction({});

    expect(result).toEqual({
      ok: true,
      data: { connections: [], ready: { google: true, microsoft: true, icloud: true } },
    });
    expect(repo.listMyCalendarConnections).toHaveBeenCalledWith(3);
  });

  it("says sync is not set up when the release has no app registration", async () => {
    configure({ clients: false });

    const result = await startCalendarConnectAction({ provider: "google" });

    expect(result).toEqual({
      ok: true,
      data: { outcome: "not-set-up", message: "Calendar sync is not set up in this version." },
    });
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("starts a Google sign-in with PKCE and keeps the verifier in a sealed cookie", async () => {
    const result = await startCalendarConnectAction({ provider: "google" });

    if (!result.ok || result.data.outcome !== "redirect")
      throw new Error("expected a sign-in address");
    const url = new URL(result.data.url);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://pm.example.com/api/calendar-sync/callback",
    );
    const [name, value, options] = cookieSet.mock.calls[0];
    expect(name).toBe(PENDING_COOKIE);
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
    expect(value).not.toContain(url.searchParams.get("state"));
    const pending = openPending(calendarSyncRuntime().cipher!, 3, value, {
      state: url.searchParams.get("state"),
      now: Date.now(),
    });
    expect(pending.provider).toBe("google");
  });

  const signInUrl = async () => {
    const result = await startCalendarConnectAction({ provider: "google" });
    if (!result.ok || result.data.outcome !== "redirect")
      throw new Error("expected a sign-in address");
    return new URL(result.data.url);
  };

  it("lets the person choose the account, hinting at the one connected", async () => {
    const first = await signInUrl();
    expect(first.searchParams.get("prompt")).toBe("consent select_account");
    expect(first.searchParams.has("login_hint")).toBe(false);

    repo.listMyCalendarConnections.mockResolvedValue([
      { provider: "google", accountEmail: "pat@example.com" },
    ]);
    expect((await signInUrl()).searchParams.get("login_hint")).toBe("pat@example.com");
  });

  it("opens the iCloud calendar this account already has instead of making another", async () => {
    repo.findAccountCalendar.mockResolvedValue("kept-calendar");
    ensureCalendar.mockResolvedValue("kept-calendar");

    await connectIcloudAction({ appleId: "pat@example.com", appPassword: appPassword() });

    expect(ensureCalendar).toHaveBeenCalledWith("kept-calendar");
    const { emailHash } = accountHashes(calendarSyncRuntime().cipher!, "icloud", {
      email: "pat@example.com",
      subject: null,
    });
    expect(repo.findAccountCalendar).toHaveBeenCalledWith(3, {
      provider: "icloud",
      accountEmail: "pat@example.com",
      emailHash,
      subjectHash: null,
    });
    expect(repo.saveCalendarConnection.mock.calls[0][1]).toMatchObject({
      calendarId: "kept-calendar",
      emailHash,
      clientIdHash: null,
    });
  });

  it.each([
    ["none was connected", [] as { calendarConnectionId: number; provider: string }[], false],
    ["it replaced another", [{ calendarConnectionId: 4, provider: "icloud" }], true],
    ["it renewed the same one", [{ calendarConnectionId: 9, provider: "icloud" }], false],
  ])("says whether another iCloud account was replaced: %s", async (_name, rows, another) => {
    repo.listMyCalendarConnections.mockResolvedValue(
      rows.map((row) => ({ ...row, accountEmail: "sam@example.com" })),
    );
    ensureCalendar.mockResolvedValue("modulus-todos");

    const result = await connectIcloudAction({
      appleId: "pat@example.com",
      appPassword: appPassword(),
    });

    expect(result).toMatchObject({ ok: true, data: { anotherAccount: another } });
  });

  it.each([
    ["google", "revoked", "done"],
    ["microsoft", "not-offered", "not-offered"],
    ["icloud", "not-offered", "not-offered"],
  ] as const)("says whether access was withdrawn: %s", async (provider, answer, revocation) => {
    repo.getConnectionForSync.mockResolvedValue(stored(provider, "old-grant"));
    revokeAtProvider.mockResolvedValue(answer);

    const result = await deleteCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toEqual({ ok: true, data: { revocation } });
    const { emailHash } = accountHashes(calendarSyncRuntime().cipher!, provider, {
      email: "pat@example.com",
      subject: null,
    });
    expect(repo.deleteCalendarConnection).toHaveBeenCalledWith(3, 7, emailHash);
  });

  it("disconnects and says access was not withdrawn when the token cannot be opened", async () => {
    repo.getConnectionForSync.mockResolvedValue(stored("google", "old-grant"));
    configure();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await deleteCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toEqual({ ok: true, data: { revocation: "failed" } });
    expect(repo.deleteCalendarConnection).toHaveBeenCalledWith(3, 7, expect.any(String));
  });

  it("refuses a provider it does not know", async () => {
    const result = await startCalendarConnectAction({ provider: "yahoo" } as never);

    expect(result.ok).toBe(false);
  });

  it("connects iCloud once Apple accepts the password, and never returns it", async () => {
    ensureCalendar.mockResolvedValue("modulus-todos");

    const result = await connectIcloudAction({
      appleId: " Pat@Example.com ",
      appPassword: appPassword(),
    });

    expect(result).toMatchObject({ ok: true, data: { outcome: "connected" } });
    expect(JSON.stringify(result)).not.toContain("abcdefghijklmnop");
    expect(icloudCalendar).toHaveBeenCalledWith(
      expect.any(Function),
      { appleId: "pat@example.com", appPassword: "abcdefghijklmnop" },
      "Africa/Nairobi",
    );
    const input = repo.saveCalendarConnection.mock.calls[0][1];
    expect(input).toMatchObject({
      provider: "icloud",
      accountEmail: "pat@example.com",
      calendarId: "modulus-todos",
    });
    const sealed = input.sealedRefreshToken as Buffer;
    expect(sealed.includes(Buffer.from("abcdefghijklmnop"))).toBe(false);
  });

  it("keeps an iCloud password Apple refused out of the database", async () => {
    ensureCalendar.mockRejectedValue(new CalendarError("signin", "401"));

    const result = await connectIcloudAction({
      appleId: "pat@example.com",
      appPassword: appPassword(),
    });

    expect(result).toMatchObject({ ok: true, data: { outcome: "refused" } });
    expect(repo.saveCalendarConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["refused", "iCloud did not allow this. Your account or organisation may block it."],
    ["item", "iCloud did not allow this. Your account or organisation may block it."],
    ["busy", "Could not connect the calendar just now. Try again."],
    ["unreachable", "Could not connect the calendar just now. Try again."],
  ] as const)("never calls a %s answer a wrong password", async (kind, message) => {
    ensureCalendar.mockRejectedValue(new CalendarError(kind, "no"));

    const result = await connectIcloudAction({
      appleId: "pat@example.com",
      appPassword: appPassword(),
    });

    expect(result).toMatchObject({ ok: true, data: { outcome: "refused", message } });
    expect(repo.saveCalendarConnection).not.toHaveBeenCalled();
  });

  it("drops the wait a provider asked for when the account is connected again", async () => {
    const now = new Date();
    holdOff(9, new CalendarError("busy", "429", { retryAfterMs: 600_000 }), now);
    ensureCalendar.mockResolvedValue("modulus-todos");

    await connectIcloudAction({ appleId: "pat@example.com", appPassword: appPassword() });

    expect(isHeld(9, now)).toBe(false);
  });

  it("stops trying Apple IDs after five in a minute", async () => {
    ensureCalendar.mockRejectedValue(new CalendarError("signin", "401"));
    const attempt = () =>
      connectIcloudAction({ appleId: "pat@example.com", appPassword: appPassword() });
    for (let i = 0; i < 5; i += 1) await attempt();

    expect(await attempt()).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(ensureCalendar).toHaveBeenCalledTimes(5);
  });

  it("says iCloud is not set up when no token key is configured", async () => {
    vi.stubEnv("CALENDAR_TOKEN_KEY", "");

    const result = await connectIcloudAction({
      appleId: "pat@example.com",
      appPassword: appPassword(),
    });

    expect(result).toMatchObject({ ok: true, data: { outcome: "not-set-up" } });
    expect(icloudCalendar).not.toHaveBeenCalled();
  });

  it("rejects an app-specific password of the wrong shape before calling Apple", async () => {
    const result = await connectIcloudAction({ appleId: "pat@example.com", appPassword: "short" });

    expect(result.ok).toBe(false);
    expect(icloudCalendar).not.toHaveBeenCalled();
  });

  it("revokes the grant at the provider before forgetting the connection", async () => {
    repo.getConnectionForSync.mockResolvedValue(stored("google", "old-grant"));
    revokeAtProvider.mockResolvedValue("revoked");

    const result = await deleteCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result.ok).toBe(true);
    expect(revokeAtProvider).toHaveBeenCalledWith(expect.any(Function), "google", "old-grant");
    expect(revokeAtProvider.mock.invocationCallOrder[0]).toBeLessThan(
      repo.deleteCalendarConnection.mock.invocationCallOrder[0],
    );
    expect(repo.deleteCalendarConnection).toHaveBeenCalledWith(3, 7, expect.any(String));
  });

  it("still forgets the connection when the provider cannot be reached", async () => {
    repo.getConnectionForSync.mockResolvedValue(stored("google", "old-grant"));
    revokeAtProvider.mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await deleteCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toEqual({ ok: true, data: { revocation: "failed" } });
    expect(repo.deleteCalendarConnection).toHaveBeenCalledWith(3, 7, expect.any(String));
  });

  it("never revokes or deletes someone else's connection", async () => {
    const { AppError } = await import("@/lib/errors");
    repo.getConnectionForSync.mockRejectedValue(new AppError("FORBIDDEN_ROW", "Not yours"));

    const result = await deleteCalendarConnectionAction({ calendarConnectionId: 8 });

    expect(result.ok).toBe(false);
    expect(revokeAtProvider).not.toHaveBeenCalled();
    expect(repo.deleteCalendarConnection).not.toHaveBeenCalled();
  });

  it("syncs now in the zone the browser reports", async () => {
    syncConnection.mockResolvedValue({ state: "synced", movedBack: [] });

    const result = await syncCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toEqual({ ok: true, data: { state: "synced", movedBack: [] } });
    expect(syncConnection).toHaveBeenCalledWith(
      3,
      7,
      expect.objectContaining({ reportedZone: "America/Lima" }),
    );
  });

  it("stops a sync while the licence is read-only, since it moves to-dos", async () => {
    licence.readOnly = true;

    const result = await syncCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toMatchObject({ ok: false, error: { code: "LICENCE_INACTIVE" } });
    expect(syncConnection).not.toHaveBeenCalled();
  });

  it("still lists and disconnects the person's own connections while the licence is read-only", async () => {
    licence.readOnly = true;
    repo.getConnectionForSync.mockResolvedValue(stored("icloud", "apple-pass"));

    expect(await listCalendarConnectionsAction({})).toMatchObject({ ok: true });
    expect(await deleteCalendarConnectionAction({ calendarConnectionId: 7 })).toMatchObject({
      ok: true,
    });
    expect(repo.deleteCalendarConnection).toHaveBeenCalledWith(3, 7, expect.any(String));
  });

  it("turns an outage into a plain message without details", async () => {
    syncConnection.mockRejectedValue(
      new CalendarError("unreachable", "503 at https://example.invalid"),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await syncCalendarConnectionAction({ calendarConnectionId: 7 });

    expect(result).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(JSON.stringify(result)).not.toContain("example.invalid");
  });
});
