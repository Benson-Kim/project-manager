import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ listMyCalendarConnections: vi.fn() }));
const sync = vi.hoisted(() => ({ syncConnection: vi.fn() }));
const next = vi.hoisted(() => ({ after: vi.fn() }));

vi.mock("../repository/calendar-connection", () => repo);
vi.mock("../sync-connection", () => sync);
vi.mock("next/server", () => next);
vi.mock("../two-way/person-time-zone", () => ({ reportedTimeZone: async () => null }));

import { queueOwnCalendarSync, syncOwnCalendars, type OwnSyncDeps } from "../own-calendars";
import { createTokenCipher } from "../two-way/token-crypto";

const deps: OwnSyncDeps = {
  runtime: {
    config: {
      tokenKey: null,
      clients: { google: null, microsoft: null },
      redirectUris: { google: null, microsoft: null },
      keyPerComputer: true,
    },
    cipher: createTokenCipher(randomBytes(32)),
  },
  fetch: vi.fn(),
  clock: () => new Date("2026-12-11T09:00:00Z"),
  reportedZone: "Africa/Nairobi",
};

const summary = (id: number, status: string) => ({ calendarConnectionId: id, status });

beforeEach(() => {
  vi.clearAllMocks();
  sync.syncConnection.mockResolvedValue({ state: "synced", movedBack: [] });
});

describe("syncOwnCalendars", () => {
  it("syncs each of the person's connections except those waiting to be connected again", async () => {
    repo.listMyCalendarConnections.mockResolvedValue([
      summary(1, "active"),
      summary(2, "reconnect"),
      summary(3, "error"),
    ]);

    await syncOwnCalendars(5, deps);

    expect(repo.listMyCalendarConnections).toHaveBeenCalledWith(5);
    expect(sync.syncConnection.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      [5, 1],
      [5, 3],
    ]);
    expect(sync.syncConnection.mock.calls[0][2]).toMatchObject({ reportedZone: "Africa/Nairobi" });
  });

  it("keeps going when one connection fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    repo.listMyCalendarConnections.mockResolvedValue([summary(1, "active"), summary(2, "active")]);
    sync.syncConnection.mockRejectedValueOnce(new Error("provider down"));

    await syncOwnCalendars(5, deps);

    expect(sync.syncConnection).toHaveBeenCalledTimes(2);
    expect(error.mock.calls[0][1]).toEqual({ calendarConnectionId: 1, name: "Error" });
    error.mockRestore();
  });

  it("runs one more pass when asked during a pass, so a save made mid-run still goes out", async () => {
    let release: () => void = () => undefined;
    repo.listMyCalendarConnections
      .mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve([summary(1, "active")]))),
      )
      .mockResolvedValue([summary(1, "active")]);

    const first = syncOwnCalendars(5, deps);
    await syncOwnCalendars(5, deps);
    await syncOwnCalendars(5, deps);
    release();
    await first;

    expect(repo.listMyCalendarConnections).toHaveBeenCalledTimes(2);
  });
});

describe("queueOwnCalendarSync", () => {
  it("does nothing when this version has no token key", async () => {
    vi.stubEnv("CALENDAR_TOKEN_KEY", "");
    await queueOwnCalendarSync(5);
    expect(next.after).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("runs the person's sync after the reply", async () => {
    vi.stubEnv("CALENDAR_TOKEN_KEY", randomBytes(32).toString("base64"));
    repo.listMyCalendarConnections.mockResolvedValue([summary(1, "active")]);

    await queueOwnCalendarSync(5);
    expect(sync.syncConnection).not.toHaveBeenCalled();
    await next.after.mock.calls[0][0]();

    expect(sync.syncConnection).toHaveBeenCalledWith(5, 1, expect.anything());
    vi.unstubAllEnvs();
  });
});
