import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getConnectionForSync = vi.hoisted(() => vi.fn());
vi.mock("../repository/calendar-connection", () => ({ getConnectionForSync }));

import { withReach } from "../connection-reach";
import type { CalendarConnectionSummary } from "../repository/calendar-connection";
import { calendarSyncRuntime } from "../sync-runtime";

const connection = { calendarConnectionId: 7, provider: "google" } as CalendarConnectionSummary;

function runtime({ desktop = true } = {}) {
  return calendarSyncRuntime({
    CALENDAR_TOKEN_KEY: randomBytes(32).toString("base64"),
    CALENDAR_LOOPBACK_PORT: desktop ? "47613" : "",
  } as unknown as NodeJS.ProcessEnv);
}

function storedUnder({ cipher }: ReturnType<typeof runtime>) {
  const secret = randomBytes(24).toString("base64url");
  return {
    userId: 3,
    provider: "google",
    sealedRefreshToken: cipher!.seal(secret, { userId: 3, purpose: "google" }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("which saved sign-ins open on this computer", () => {
  it("says yes for one sealed here and passes on no token", async () => {
    const here = runtime();
    getConnectionForSync.mockResolvedValue(storedUnder(here));

    await expect(withReach(3, [connection], here)).resolves.toEqual([
      { ...connection, reachable: true },
    ]);
    expect(getConnectionForSync).toHaveBeenCalledWith(3, 7);
  });

  it("says no for one sealed with another computer's key", async () => {
    getConnectionForSync.mockResolvedValue(storedUnder(runtime()));

    await expect(withReach(3, [connection], runtime())).resolves.toEqual([
      { ...connection, reachable: false },
    ]);
  });

  it("does not ask in the server edition, which has one key", async () => {
    await expect(withReach(3, [connection], runtime({ desktop: false }))).resolves.toEqual([
      { ...connection, reachable: true },
    ]);
    expect(getConnectionForSync).not.toHaveBeenCalled();
  });

  it("does not call another failure another computer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    getConnectionForSync.mockRejectedValue(new Error("database not answering"));

    await expect(withReach(3, [connection], runtime())).resolves.toEqual([
      { ...connection, reachable: true },
    ]);
  });
});
