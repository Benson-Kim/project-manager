import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { resetSweepCooldown } from "@/lib/files/sweep-guard";
import { resetRateLimits } from "@/lib/rate-limit";

const VALID_TOKEN = "s".repeat(32);
let sweepConfigured = true;
vi.mock("@/lib/files/sweep-config", () => ({
  getFileSweepConfig: () => (sweepConfigured ? { sweepToken: VALID_TOKEN } : null),
}));

let uploadsOn = true;
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ TRUSTED_PROXY_COUNT: 0 }),
  uploadsEnabled: () => uploadsOn,
}));

const logRefusal = vi.fn();
vi.mock("@/lib/refusal-log", () => ({
  logRefusal: (...args: unknown[]) => logRefusal(...args),
}));

vi.mock("@/lib/files/store", () => ({
  uploadsRoot: async () => "/uploads",
}));

const sweepOrphanFiles = vi.fn();
vi.mock("@/lib/files/sweep", () => ({
  SWEEP_GRACE_DAYS: 30,
  sweepOrphanFiles: (...args: unknown[]) => sweepOrphanFiles(...args),
}));

const listRetainedHashesSystem = vi.fn();
const recordFileSweepAudit = vi.fn();
const withFileSweepLock = vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(null));
vi.mock("@/modules/file-storage/repository/sweep", () => ({
  withFileSweepLock: (run: (tx: unknown) => Promise<unknown>) => withFileSweepLock(run),
  listRetainedHashesSystem: (...args: unknown[]) => listRetainedHashesSystem(...args),
  recordFileSweepAudit: (...args: unknown[]) => recordFileSweepAudit(...args),
}));

import { POST } from "../route";

function makeRequest(token?: string, query = ""): Request {
  return new Request(`http://localhost/api/internal/files/sweep${query}`, {
    method: "POST",
    headers: token !== undefined ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("POST /api/internal/files/sweep", () => {
  beforeEach(() => {
    sweepConfigured = true;
    uploadsOn = true;
    vi.clearAllMocks();
    resetRateLimits();
    resetSweepCooldown();
    listRetainedHashesSystem.mockResolvedValue(new Set(["a".repeat(64)]));
    sweepOrphanFiles.mockResolvedValue({ deleted: 3, kept: 5, tempDeleted: 1 });
    recordFileSweepAudit.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 503 when FILES_SWEEP_TOKEN is not configured", async () => {
    sweepConfigured = false;
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(503);
    expect(sweepOrphanFiles).not.toHaveBeenCalled();
  });

  it("returns 401 on missing or mismatched bearer token and rate-limits bursts", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await POST(makeRequest("wrong-token"));
      expect(res.status).toBe(401);
    }
    const limited = await POST(makeRequest("wrong-token"));
    expect(limited.status).toBe(429);
    expect(logRefusal).toHaveBeenCalledWith("files-sweep", "bad-token");
    expect(logRefusal).toHaveBeenCalledWith("files-sweep", "rate-limited");
    expect(sweepOrphanFiles).not.toHaveBeenCalled();
  });

  it("skips cleanly when uploads are disabled", async () => {
    uploadsOn = false;
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      skipped: "uploads-disabled",
      deleted: 0,
      kept: 0,
      tempDeleted: 0,
    });
    expect(listRetainedHashesSystem).not.toHaveBeenCalled();
    expect(sweepOrphanFiles).not.toHaveBeenCalled();
  });

  it("runs sweepOrphanFiles with system retained hashes and records Sweep audit", async () => {
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 3, kept: 5, tempDeleted: 1 });
    expect(listRetainedHashesSystem).toHaveBeenCalledWith(30, null);
    expect(sweepOrphanFiles).toHaveBeenCalledWith("/uploads", new Set(["a".repeat(64)]), {
      graceDays: 30,
    });
    expect(recordFileSweepAudit).toHaveBeenCalledWith(
      {
        deleted: 3,
        kept: 5,
        tempDeleted: 1,
        source: "scheduled",
        actorUserId: null,
      },
      null,
    );
  });

  it("records desktop source only when BACKUP_STATUS_FILE is set and rejects unknown sources", async () => {
    expect((await POST(makeRequest(VALID_TOKEN, "?source=evil"))).status).toBe(400);

    await POST(makeRequest(VALID_TOKEN, "?source=desktop"));
    expect(recordFileSweepAudit).toHaveBeenCalledWith(
      expect.objectContaining({ source: "scheduled" }),
      null,
    );

    resetSweepCooldown();
    vi.stubEnv("BACKUP_STATUS_FILE", "C:\\ProgramData\\Modulus\\backup-status.json");
    const desktopRes = await POST(makeRequest(VALID_TOKEN, "?source=desktop"));
    expect(desktopRes.status).toBe(200);
    expect(recordFileSweepAudit).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "desktop" }),
      null,
    );
  });

  it("returns 409 on SQL sweep lock CONFLICT and 500 JSON with no-store on unexpected errors", async () => {
    withFileSweepLock.mockRejectedValueOnce(new AppError("CONFLICT", "busy"));
    const conflict = await POST(makeRequest(VALID_TOKEN));
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get("cache-control")).toBe("no-store");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      resetSweepCooldown();
      withFileSweepLock.mockRejectedValueOnce(new Error("EIO disk error"));
      const failed = await POST(makeRequest(VALID_TOKEN));
      expect(failed.status).toBe(500);
      expect(failed.headers.get("cache-control")).toBe("no-store");
      expect(await failed.json()).toEqual({ error: "Orphan file sweep failed" });
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns 409 during cooldown window without running a second sweep", async () => {
    expect((await POST(makeRequest(VALID_TOKEN))).status).toBe(200);
    const second = await POST(makeRequest(VALID_TOKEN));
    expect(second.status).toBe(409);
    expect(sweepOrphanFiles).toHaveBeenCalledTimes(1);
  });
});
