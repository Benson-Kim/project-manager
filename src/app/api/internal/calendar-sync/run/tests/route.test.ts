import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({
  logRefusal: vi.fn(),
  refuseIfReadOnly: vi.fn(),
  syncAllConnections: vi.fn(),
  calendarSyncRuntime: vi.fn(),
}));

vi.mock("@/lib/refusal-log", () => ({ logRefusal: mocks.logRefusal }));
vi.mock("@/lib/licence/write-check", () => ({ refuseIfReadOnly: mocks.refuseIfReadOnly }));
vi.mock("@/modules/calendar-sync/sync-runtime", () => ({
  calendarSyncRuntime: mocks.calendarSyncRuntime,
}));
vi.mock("@/modules/calendar-sync/sync-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/calendar-sync/sync-job")>()),
  syncAllConnections: mocks.syncAllConnections,
}));

import { POST } from "../route";

const jobToken = randomBytes(24).toString("hex");
const cipher = { seal: vi.fn(), open: vi.fn() };
const config = { tokenKey: Buffer.alloc(32), clients: { google: null, microsoft: null } };
const summary = { attempted: 2, synced: 1, partial: 0, reconnect: 1, notSetUp: 0, failed: 0 };

function call(token: string | null) {
  return POST(
    new Request("http://localhost/api/internal/calendar-sync/run", {
      method: "POST",
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
    }),
  );
}

describe("POST /api/internal/calendar-sync/run", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    vi.stubEnv("CALENDAR_SYNC_DISPATCH_TOKEN", jobToken);
    mocks.calendarSyncRuntime.mockReturnValue({ config, cipher });
    mocks.refuseIfReadOnly.mockResolvedValue(false);
    mocks.syncAllConnections.mockResolvedValue(summary);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("syncs every connection with the scheduler's token and reports the counts", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const res = await call(jobToken);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(summary);
    expect(info).toHaveBeenCalledExactlyOnceWith("[calendar-sync] background run:", {
      ...summary,
      durationMs: expect.any(Number),
    });
    expect(mocks.syncAllConnections).toHaveBeenCalledWith(
      { config, cipher },
      { fetch, now: expect.any(Date) },
    );
    expect(mocks.logRefusal).not.toHaveBeenCalled();
  });

  it("is switched off without a token long enough to be a secret", async () => {
    vi.stubEnv("CALENDAR_SYNC_DISPATCH_TOKEN", jobToken.slice(0, 31));
    const res = await call(jobToken.slice(0, 31));
    expect(res.status).toBe(503);
    expect(mocks.syncAllConnections).not.toHaveBeenCalled();
  });

  it("is switched off when no key protects the calendar tokens", async () => {
    mocks.calendarSyncRuntime.mockReturnValue({ config, cipher: null });
    const res = await call(jobToken);
    expect(res.status).toBe(503);
    expect(mocks.syncAllConnections).not.toHaveBeenCalled();
  });

  it.each([
    ["no token", null],
    ["another token", randomBytes(24).toString("hex")],
    ["the token with one character more", `${jobToken}0`],
  ])("refuses %s and syncs nothing", async (_name, token) => {
    const res = await call(token);
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.logRefusal).toHaveBeenCalledWith("calendar-sync-run", "bad-token");
    expect(mocks.syncAllConnections).not.toHaveBeenCalled();
    expect(mocks.refuseIfReadOnly).not.toHaveBeenCalled();
  });

  it("slows down a caller who keeps guessing", async () => {
    const guess = randomBytes(24).toString("hex");
    for (let i = 0; i < 10; i++) expect((await call(guess)).status).toBe(401);
    const blocked = await call(guess);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(mocks.logRefusal).toHaveBeenLastCalledWith("calendar-sync-run", "rate-limited");
  });

  it("skips the run while the licence is read-only", async () => {
    mocks.refuseIfReadOnly.mockResolvedValue(true);
    const res = await call(jobToken);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: "read-only" });
    expect(mocks.syncAllConnections).not.toHaveBeenCalled();
  });

  it("runs one pass at a time", async () => {
    let release!: () => void;
    mocks.syncAllConnections.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(summary))),
    );
    const first = call(jobToken);
    await vi.waitFor(() => expect(mocks.syncAllConnections).toHaveBeenCalledTimes(1));
    const second = await call(jobToken);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect((await call(jobToken)).status).toBe(200);
  });

  it("logs a failed pass with a reference and frees the next one", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.syncAllConnections.mockRejectedValueOnce(new Error("database is down"));
    const res = await call(jobToken);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.reference).toMatch(/^[0-9a-f]{8}$/);
    expect(error).toHaveBeenCalledWith(
      "[calendar-sync] background run failed:",
      expect.objectContaining({ reference: body.reference, message: "database is down" }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(jobToken);
    expect((await call(jobToken)).status).toBe(200);
    error.mockRestore();
  });
});
