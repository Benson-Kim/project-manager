import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listActiveConnections: vi.fn(),
  syncConnection: vi.fn(),
}));

vi.mock("../repository/calendar-connection", () => ({
  listActiveConnections: mocks.listActiveConnections,
}));
vi.mock("../sync-connection", () => ({ syncConnection: mocks.syncConnection }));

import { readSyncJobToken, syncAllConnections } from "../sync-job";
import { CalendarError } from "../two-way/calendar-port";
import type { CalendarSyncConfig } from "../two-way/sync-config";
import type { TokenCipher } from "../two-way/token-crypto";

const runtime = {
  config: { tokenKey: Buffer.alloc(32) } as CalendarSyncConfig,
  cipher: {} as TokenCipher,
};
const now = new Date("2026-12-11T06:00:00Z");
const deps = { fetch: vi.fn(), now };

function connections(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    calendarConnectionId: 100 + i,
    userId: i + 1,
  }));
}

describe("syncAllConnections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncs each connection as its owner, in the zone saved with the connection", async () => {
    mocks.listActiveConnections.mockResolvedValue(connections(2));
    mocks.syncConnection.mockResolvedValue({ state: "synced", movedBack: [] });
    await syncAllConnections(runtime, deps);
    expect(mocks.syncConnection).toHaveBeenCalledWith(1, 100, {
      config: runtime.config,
      cipher: runtime.cipher,
      fetch: deps.fetch,
      now,
      reportedZone: null,
    });
    expect(mocks.syncConnection).toHaveBeenCalledWith(2, 101, expect.anything());
  });

  it("counts every outcome", async () => {
    mocks.listActiveConnections.mockResolvedValue(connections(4));
    mocks.syncConnection
      .mockResolvedValueOnce({ state: "synced", movedBack: [] })
      .mockResolvedValueOnce({ state: "partial", movedBack: [] })
      .mockResolvedValueOnce({ state: "reconnect" })
      .mockResolvedValueOnce({ state: "not-set-up" });
    expect(await syncAllConnections(runtime, deps)).toEqual({
      attempted: 4,
      synced: 1,
      partial: 1,
      reconnect: 1,
      notSetUp: 1,
      failed: 0,
    });
  });

  it("counts a calendar that stopped a sync as failed", async () => {
    mocks.listActiveConnections.mockResolvedValue(connections(2));
    mocks.syncConnection
      .mockResolvedValueOnce({ state: "busy", provider: "google" })
      .mockResolvedValueOnce({ state: "elsewhere" });
    expect(await syncAllConnections(runtime, deps)).toMatchObject({ failed: 1, notSetUp: 1 });
  });

  it("keeps going past a failed connection and logs only its id and a safe reason", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refresh = randomBytes(16).toString("hex");
    mocks.listActiveConnections.mockResolvedValue(connections(9));
    mocks.syncConnection.mockImplementation(async (userId: number) => {
      if (userId === 2) throw new Error(`provider said no to refresh_token=${refresh}`);
      return { state: "synced", movedBack: [] };
    });
    const summary = await syncAllConnections(runtime, deps);
    expect(summary).toMatchObject({ attempted: 9, synced: 8, failed: 1 });
    expect(mocks.syncConnection).toHaveBeenCalledTimes(9);
    expect(error).toHaveBeenCalledWith(
      "[calendar-sync] background sync failed:",
      expect.objectContaining({ calendarConnectionId: 101 }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(refresh);
    error.mockRestore();
  });

  it("logs the calendar's own reason when the failure is one of ours", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.listActiveConnections.mockResolvedValue(connections(1));
    mocks.syncConnection.mockRejectedValue(
      new CalendarError("unreachable", "The calendar service could not be reached."),
    );
    await syncAllConnections(runtime, deps);
    expect(error).toHaveBeenCalledWith("[calendar-sync] background sync failed:", {
      calendarConnectionId: 100,
      name: "CalendarError",
      kind: "unreachable",
      message: "The calendar service could not be reached.",
    });
    error.mockRestore();
  });

  it("never runs more than four syncs at once", async () => {
    let running = 0;
    let most = 0;
    mocks.listActiveConnections.mockResolvedValue(connections(10));
    mocks.syncConnection.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return { state: "synced", movedBack: [] };
    });
    await syncAllConnections(runtime, deps);
    expect(most).toBe(4);
    expect(mocks.syncConnection).toHaveBeenCalledTimes(10);
  });

  it("does nothing when nobody has connected a calendar", async () => {
    mocks.listActiveConnections.mockResolvedValue([]);
    expect(await syncAllConnections(runtime, deps)).toMatchObject({ attempted: 0, failed: 0 });
    expect(mocks.syncConnection).not.toHaveBeenCalled();
  });
});

describe("readSyncJobToken", () => {
  it("switches the job on only with a token long enough to be a secret", () => {
    const token = randomBytes(16).toString("hex");
    expect(readSyncJobToken({ CALENDAR_SYNC_DISPATCH_TOKEN: ` ${token} ` })).toBe(token);
    expect(readSyncJobToken({ CALENDAR_SYNC_DISPATCH_TOKEN: token.slice(1) })).toBeNull();
    expect(readSyncJobToken({ CALENDAR_SYNC_DISPATCH_TOKEN: "   " })).toBeNull();
    expect(readSyncJobToken({})).toBeNull();
  });
});
