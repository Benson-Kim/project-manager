import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { calendarSyncFaults } from "@/lib/messages/calendar";
import {
  RECONNECT_MESSAGE,
  type SyncDeps,
  syncConnection,
  UNEXPECTED_FAILURE,
} from "../sync-connection";
import { clientIdHash } from "../two-way/account-identity";
import { CalendarError } from "../two-way/calendar-port";
import { OAuthError } from "../two-way/oauth-client";
import type { CalendarProvider, CalendarSyncConfig } from "../two-way/sync-config";
import { createTokenCipher } from "../two-way/token-crypto";

const repo = vi.hoisted(() => ({
  getConnectionForSync: vi.fn(),
  listEventLinks: vi.fn(),
  applyLinkChanges: vi.fn(),
  recordSync: vi.fn(),
  recordSyncAttempt: vi.fn(),
  setConnectionCalendar: vi.fn(),
}));
vi.mock("../repository/calendar-connection", () => repo);

const loadTodoEvents = vi.hoisted(() => vi.fn());
vi.mock("../load-todo-events", () => ({ loadTodoEvents }));

const refreshAccess = vi.hoisted(() => vi.fn());
vi.mock("../two-way/oauth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../two-way/oauth-client")>()),
  refreshAccess,
}));

const ports = vi.hoisted(() => ({
  googleCalendar: vi.fn(),
  microsoftCalendar: vi.fn(),
  icloudCalendar: vi.fn(),
}));
vi.mock("../two-way/google-calendar", () => ({ googleCalendar: ports.googleCalendar }));
vi.mock("../two-way/microsoft-calendar", () => ({ microsoftCalendar: ports.microsoftCalendar }));
vi.mock("../two-way/icloud-calendar", () => ({ icloudCalendar: ports.icloudCalendar }));

const runSync = vi.hoisted(() => vi.fn());
vi.mock("../two-way/sync-run", () => ({ runSync }));
vi.mock("../two-way/todo-mover", () => ({ createTodoMover: () => ({}) }));

const key = randomBytes(32);
const cipher = createTokenCipher(key);
const port = { name: "port" };
const now = new Date("2026-12-11T21:30:00Z");

const config: CalendarSyncConfig = {
  tokenKey: key,
  clients: {
    google: { clientId: "google-client", clientSecret: null },
    microsoft: { clientId: "microsoft-client", clientSecret: null },
  },
  redirectUris: {
    google: "http://127.0.0.1:47613/callback",
    microsoft: "http://localhost:47613/callback",
  },
  keyPerComputer: false,
};

function deps(over: Partial<SyncDeps> = {}): SyncDeps {
  return { config, cipher, fetch: vi.fn(), now, reportedZone: null, ...over };
}

function connection(provider: CalendarProvider, over: Record<string, unknown> = {}) {
  const plain = provider === "icloud" ? "apple-app-pass" : "old-grant";
  return {
    calendarConnectionId: 7,
    userId: 3,
    provider,
    accountEmail: "pat@example.com",
    sealedRefreshToken: cipher.seal(plain, { userId: 3, purpose: provider }),
    calendarId: "cal-1",
    timeZone: "Africa/Nairobi",
    cursor: "cursor-1",
    status: "active",
    rowVer: Buffer.from([0, 0, 0, 0, 0, 0, 0, 9]),
    ...over,
  };
}

const outcome = {
  calendarId: "cal-2",
  cursor: "cursor-2",
  movedBack: [{ todoItemId: 5, occursAt: null }],
  refused: 0,
  unreached: 0,
  unfinished: false,
  contested: false,
  stoppedBy: null,
  progressed: true,
};
const LINKS = [{ todoItemId: 4, occursAt: null, externalEventId: "e-4" }];

beforeEach(() => {
  vi.clearAllMocks();
  repo.listEventLinks.mockResolvedValue([]);
  repo.applyLinkChanges.mockResolvedValue(undefined);
  repo.recordSync.mockResolvedValue(undefined);
  repo.recordSyncAttempt.mockResolvedValue(undefined);
  loadTodoEvents.mockResolvedValue([]);
  refreshAccess.mockResolvedValue({
    accessToken: "short-lived",
    refreshToken: null,
    expiresInSeconds: 3600,
  });
  for (const factory of Object.values(ports)) factory.mockReturnValue(port);
  runSync.mockResolvedValue(outcome);
});

describe("syncConnection", () => {
  it("syncs a Google calendar and saves the links before the new cursor", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockImplementation(async ({ store }) => {
      await store.saveLinks(LINKS);
      return outcome;
    });

    const result = await syncConnection(3, 7, deps({ reportedZone: "America/Lima" }));

    expect(result).toEqual({ state: "synced", movedBack: outcome.movedBack });
    expect(refreshAccess).toHaveBeenCalledWith(
      expect.any(Function),
      "google",
      config.clients.google,
      "old-grant",
    );
    expect(ports.googleCalendar).toHaveBeenCalledWith(expect.any(Function), "short-lived", {
      timeZone: "America/Lima",
      pace: expect.anything(),
    });
    expect(loadTodoEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 3,
        projectId: null,
        onlyMine: true,
        today: "2026-12-11",
      }),
    );
    expect(runSync).toHaveBeenCalledWith(
      expect.objectContaining({
        port,
        calendarId: "cal-1",
        cursor: "cursor-1",
        timeZone: "America/Lima",
      }),
    );
    expect(repo.applyLinkChanges).toHaveBeenCalledWith(3, 7, "cal-1", LINKS);
    expect(repo.listEventLinks).toHaveBeenCalledWith(3, 7, "2026-11-27");
    expect(repo.recordSync).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ calendarConnectionId: 7 }),
      {
        status: "active",
        cursor: "cursor-2",
        calendarId: "cal-2",
        lastError: null,
        errorKind: null,
        sealedRefreshToken: null,
        timeZone: "America/Lima",
        linksBefore: "2026-11-27",
      },
    );
    expect(repo.applyLinkChanges.mock.invocationCallOrder[0]).toBeLessThan(
      repo.recordSync.mock.invocationCallOrder[0],
    );
  });

  it("takes today from the person's zone, not the server's", async () => {
    repo.getConnectionForSync.mockResolvedValue(
      connection("google", { timeZone: "Pacific/Auckland" }),
    );

    await syncConnection(3, 7, deps());

    expect(loadTodoEvents).toHaveBeenCalledWith(expect.objectContaining({ today: "2026-12-12" }));
  });

  it("keeps a rotated refresh grant sealed for this person and provider", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("microsoft"));
    refreshAccess.mockResolvedValue({
      accessToken: "short-lived",
      refreshToken: "new-grant",
      expiresInSeconds: 3600,
    });

    await syncConnection(3, 7, deps());

    const saved = repo.recordSync.mock.calls[0][2].sealedRefreshToken as Buffer;
    expect(cipher.open(saved, { userId: 3, purpose: "microsoft" })).toBe("new-grant");
    expect(ports.microsoftCalendar).toHaveBeenCalledWith(expect.any(Function), "short-lived", {
      pace: expect.anything(),
    });
  });

  it("opens iCloud with the Apple ID and the stored app password, in the stored zone", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("icloud"));

    await syncConnection(3, 7, deps({ reportedZone: "Not/AZone" }));

    expect(refreshAccess).not.toHaveBeenCalled();
    expect(ports.icloudCalendar).toHaveBeenCalledWith(
      expect.any(Function),
      { appleId: "pat@example.com", appPassword: "apple-app-pass" },
      "Africa/Nairobi",
      expect.any(Function),
    );
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({
      timeZone: null,
      sealedRefreshToken: null,
    });
  });

  it("asks to connect again when the provider refuses the grant", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    refreshAccess.mockRejectedValue(new OAuthError("signin", "invalid_grant"));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });
    expect(runSync).not.toHaveBeenCalled();
    expect(repo.recordSync).toHaveBeenCalledWith(3, expect.anything(), {
      status: "reconnect",
      cursor: "cursor-1",
      calendarId: "cal-1",
      lastError: RECONNECT_MESSAGE,
      errorKind: "signin",
    });
  });

  it("asks to sign in again when the registration has changed, without trying the token", async () => {
    repo.getConnectionForSync.mockResolvedValue(
      connection("google", { clientIdHash: clientIdHash("the-client-before") }),
    );

    for (let run = 0; run < 3; run += 1)
      await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });

    expect(refreshAccess).not.toHaveBeenCalled();
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({ errorKind: "signin" });
  });

  it("syncs when the registration is the one the sign-in was made with", async () => {
    repo.getConnectionForSync.mockResolvedValue(
      connection("google", { clientIdHash: clientIdHash("google-client") }),
    );

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({ state: "synced" });
  });

  it("asks to connect again when the stored grant was sealed for someone else", async () => {
    const sealedForOther = cipher.seal("old-grant", { userId: 99, purpose: "google" });
    repo.getConnectionForSync.mockResolvedValue(
      connection("google", { sealedRefreshToken: sealedForOther }),
    );

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });
    expect(refreshAccess).not.toHaveBeenCalled();
  });

  it("asks to connect again when the calendar refuses access, saving no links", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("icloud"));
    runSync.mockRejectedValue(new CalendarError("signin", "401"));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });
    expect(repo.applyLinkChanges).not.toHaveBeenCalled();
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({ status: "reconnect" });
  });

  const unreachable = { state: "unreachable", provider: "google" };
  const offline = () => new CalendarError("unreachable", "offline");

  it("says an outage is one, noting the failed try and why", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockRejectedValue(offline());

    await expect(syncConnection(3, 7, deps())).resolves.toEqual(unreachable);
    expect(repo.recordSync).not.toHaveBeenCalled();
    expect(repo.recordSyncAttempt).toHaveBeenCalledExactlyOnceWith(
      3,
      expect.objectContaining({ calendarConnectionId: 7 }),
      {
        failure: calendarSyncFaults.unreachable,
        errorKind: "unreachable",
        sealedRefreshToken: null,
      },
    );
  });

  it("never stores the text of an error that is not our own", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    loadTodoEvents.mockRejectedValue(new Error("Login failed for user 'sa'"));

    await expect(syncConnection(3, 7, deps())).rejects.toThrow("Login failed");
    expect(repo.recordSyncAttempt.mock.calls[0][2]).toMatchObject({ failure: UNEXPECTED_FAILURE });
  });

  it("notes the try when the provider cannot be reached for a sign-in", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    refreshAccess.mockRejectedValue(new OAuthError("unreachable", "503"));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual(unreachable);
    expect(repo.recordSyncAttempt).toHaveBeenCalledOnce();
    expect(repo.recordSync).not.toHaveBeenCalled();
  });

  it.each([
    ["setup", calendarSyncFaults.setup("Google Calendar")],
    ["refused", calendarSyncFaults.refused("Google Calendar")],
  ] as const)("never asks to sign in again for a %s fault", async (fault, sentence) => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    refreshAccess.mockRejectedValue(new OAuthError(fault, "no"));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({
      state: fault,
      provider: "google",
    });
    expect(repo.recordSync).not.toHaveBeenCalled();
    expect(repo.recordSyncAttempt.mock.calls[0][2]).toMatchObject({ failure: sentence });
  });

  it("notes a rate limit in place of an older problem, without counting it", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockRejectedValue(new CalendarError("busy", "429", { status: 429 }));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({
      state: "busy",
      provider: "google",
    });
    expect(repo.recordSyncAttempt.mock.calls[0][2]).toEqual({
      failure: calendarSyncFaults.busy("Google Calendar"),
      errorKind: "busy",
      sealedRefreshToken: null,
      counts: false,
    });
  });

  it("does not call a run clean when an event changed under it", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({ ...outcome, contested: true });

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({
      state: "partial",
      movedBack: outcome.movedBack,
    });
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({ lastError: null });
  });

  it("leaves a calendar alone for as long as it asked", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google", { calendarConnectionId: 71 }));
    runSync.mockRejectedValueOnce(
      new CalendarError("busy", "429", { status: 429, retryAfterMs: 120_000 }),
    );
    const at = (ms: number) => deps({ now: new Date(now.getTime() + ms) });

    await syncConnection(3, 71, at(0));
    await expect(syncConnection(3, 71, at(60_000))).resolves.toMatchObject({ state: "busy" });
    expect(refreshAccess).toHaveBeenCalledTimes(1);

    await expect(syncConnection(3, 71, at(121_000))).resolves.toMatchObject({ state: "synced" });
  });

  it("reports why the sync stopped even when the try cannot be noted", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockRejectedValue(offline());
    repo.recordSyncAttempt.mockRejectedValue(new Error("database down"));

    await expect(syncConnection(3, 7, deps())).resolves.toEqual(unreachable);
  });

  it("still keeps a rotated grant when the sync then fails", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("microsoft"));
    refreshAccess.mockResolvedValue({
      accessToken: "short-lived",
      refreshToken: "new-grant",
      expiresInSeconds: 3600,
    });
    runSync.mockRejectedValue(offline());

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({ state: "unreachable" });
    expect(repo.recordSync).not.toHaveBeenCalled();
    const kept = repo.recordSyncAttempt.mock.calls[0][2].sealedRefreshToken as Buffer;
    expect(cipher.open(kept, { userId: 3, purpose: "microsoft" })).toBe("new-grant");
  });

  it("lets a sync that finished first win", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    repo.recordSync.mockRejectedValue(new AppError("CONFLICT", "changed"));

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({ state: "synced" });
  });

  it("reports a partial sync but keeps the connection active", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({ ...outcome, stoppedBy: offline() });

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({
      state: "partial",
      left: { why: "someUnreached" },
    });
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({
      lastError: calendarSyncFaults.someUnreached("Google Calendar"),
      status: "active",
      cursor: "cursor-2",
      linksBefore: null,
    });
  });

  it("counts a run that got nothing done as a failed try, never as a lost sign-in", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({
      ...outcome,
      stoppedBy: new CalendarError("refused", "refused"),
      progressed: false,
    });

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({
      state: "refused",
      provider: "google",
    });
    expect(repo.recordSync).not.toHaveBeenCalled();
    expect(repo.recordSyncAttempt.mock.calls[0][2]).toMatchObject({
      failure: calendarSyncFaults.refused("Google Calendar"),
    });
  });

  it("asks to connect again when the calendar stops taking a new token part way", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({ ...outcome, stoppedBy: new CalendarError("signin", "401") });

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });
  });

  it("keeps a rotated grant when the calendar then asks for a new sign-in", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    refreshAccess.mockResolvedValue({
      accessToken: "short-lived",
      refreshToken: "new-grant",
      expiresInSeconds: 3600,
    });
    for (const stoppedBy of [new CalendarError("signin", "401"), null]) {
      repo.recordSync.mockClear();
      if (stoppedBy) runSync.mockResolvedValueOnce({ ...outcome, stoppedBy });
      else runSync.mockRejectedValueOnce(new CalendarError("signin", "401"));

      await expect(syncConnection(3, 7, deps())).resolves.toEqual({ state: "reconnect" });

      const kept = repo.recordSync.mock.calls[0][2].sealedRefreshToken as Buffer;
      expect(cipher.open(kept, { userId: 3, purpose: "google" })).toBe("new-grant");
    }
  });

  it("names an outage, not a refusal, when some changes did not get there", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({ ...outcome, refused: 1, unreached: 1 });

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({
      state: "partial",
      left: { why: "someUnreached" },
    });
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({
      lastError: calendarSyncFaults.someUnreached("Google Calendar"),
    });
  });

  it("says the storage is full when it is", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockRejectedValue(new CalendarError("full", "507", { status: 507 }));

    await expect(syncConnection(3, 7, deps())).resolves.toMatchObject({ state: "full" });
    expect(repo.recordSyncAttempt.mock.calls[0][2]).toMatchObject({
      failure: calendarSyncFaults.full("Google Calendar"),
    });
  });

  it("keeps a note when the calendar would not take some changes", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    runSync.mockResolvedValue({ ...outcome, refused: 2 });

    await expect(syncConnection(3, 7, deps())).resolves.toEqual({
      state: "partial",
      movedBack: outcome.movedBack,
      left: { why: "someRefused", provider: "google" },
    });
    expect(repo.recordSync.mock.calls[0][2]).toMatchObject({
      status: "active",
      lastError: calendarSyncFaults.someRefused("Google Calendar"),
    });
  });

  it("stores a calendar made afresh at once, and ends the run on the row it then has", async () => {
    const changed = Buffer.from([0, 0, 0, 0, 0, 0, 0, 10]);
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    repo.setConnectionCalendar.mockResolvedValue(changed);
    runSync.mockImplementation(async ({ store }) => {
      await store.setCalendar("cal-2");
      return outcome;
    });

    await syncConnection(3, 7, deps());

    expect(repo.setConnectionCalendar).toHaveBeenCalledWith(3, expect.anything(), "cal-2");
    expect(repo.recordSync.mock.calls[0][1]).toMatchObject({ rowVer: changed });
  });

  it("leaves a grant sealed on another computer alone on the desktop", async () => {
    const otherComputer = createTokenCipher(randomBytes(32));
    repo.getConnectionForSync.mockResolvedValue(
      connection("google", {
        sealedRefreshToken: otherComputer.seal("old-grant", { userId: 3, purpose: "google" }),
      }),
    );

    await expect(
      syncConnection(3, 7, deps({ config: { ...config, keyPerComputer: true } })),
    ).resolves.toEqual({ state: "elsewhere" });
    expect(refreshAccess).not.toHaveBeenCalled();
    expect(repo.recordSync).not.toHaveBeenCalled();
  });

  it("does nothing when the release has no app registration for the provider", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));
    const unset = { ...config, clients: { google: null, microsoft: null } };

    await expect(syncConnection(3, 7, deps({ config: unset }))).resolves.toEqual({
      state: "not-set-up",
    });
    expect(refreshAccess).not.toHaveBeenCalled();
    expect(repo.recordSync).not.toHaveBeenCalled();
    expect(repo.recordSyncAttempt).toHaveBeenCalledExactlyOnceWith(3, expect.anything(), {
      failure: null,
      sealedRefreshToken: null,
    });
  });

  it("runs one sync at a time per connection", async () => {
    repo.getConnectionForSync.mockResolvedValue(connection("google"));

    const [first, second] = await Promise.all([
      syncConnection(3, 7, deps()),
      syncConnection(3, 7, deps()),
    ]);

    expect(first).toBe(second);
    expect(runSync).toHaveBeenCalledTimes(1);
  });

  it("never lets another person join a run on a connection that is not theirs", async () => {
    let release: (value: unknown) => void = () => undefined;
    runSync.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    repo.getConnectionForSync.mockImplementation((actor: number) =>
      actor === 3
        ? Promise.resolve(connection("google"))
        : Promise.reject(new AppError("FORBIDDEN_ROW", "Not your connection")),
    );

    const owner = syncConnection(3, 7, deps());
    const other = syncConnection(4, 7, deps());
    await expect(other).rejects.toMatchObject({ code: "FORBIDDEN_ROW" });
    release(outcome);

    await expect(owner).resolves.toEqual({ state: "synced", movedBack: outcome.movedBack });
    expect(repo.getConnectionForSync).toHaveBeenCalledWith(4, 7);
    expect(runSync).toHaveBeenCalledTimes(1);
  });
});
