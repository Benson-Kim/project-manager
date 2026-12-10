import { beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("@/modules/file-storage/repository/sweep", () => ({
  listRetainedHashesSystem: (...args: unknown[]) => listRetainedHashesSystem(...args),
  recordFileSweepAudit: (...args: unknown[]) => recordFileSweepAudit(...args),
}));

import { POST } from "../route";

function makeRequest(token?: string): Request {
  return new Request("http://localhost/api/internal/files/sweep", {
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
    expect(listRetainedHashesSystem).toHaveBeenCalledWith(30);
    expect(sweepOrphanFiles).toHaveBeenCalledWith("/uploads", new Set(["a".repeat(64)]), {
      graceDays: 30,
    });
    expect(recordFileSweepAudit).toHaveBeenCalledWith({
      deleted: 3,
      kept: 5,
      tempDeleted: 1,
      source: "scheduled",
      actorUserId: null,
    });
  });

  it("returns 409 during cooldown window without running a second sweep", async () => {
    expect((await POST(makeRequest(VALID_TOKEN))).status).toBe(200);
    const second = await POST(makeRequest(VALID_TOKEN));
    expect(second.status).toBe(409);
    expect(sweepOrphanFiles).toHaveBeenCalledTimes(1);
  });
});
