import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoalescedProbe } from "@/lib/coalesced-probe";

vi.mock("@/lib/db", () => ({
  execProc: vi.fn(),
}));

import { execProc } from "@/lib/db";
import { GET } from "../route";

const mockExecProc = vi.mocked(execProc);
const HEALTH_PROBE_KEY = Symbol.for("modulus.health.coalescedProbe");

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    (globalThis as Record<symbol, CoalescedProbe<unknown[]> | undefined>)[
      HEALTH_PROBE_KEY
    ]?.clear();
  });

  it("returns 200 with no-store when the lightweight DB probe succeeds", async () => {
    mockExecProc.mockResolvedValue([{ RoleId: 1, Name: "Admin", SortOrder: 1 }]);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true });
    expect(mockExecProc).toHaveBeenCalledWith("usp_Role_List");
  });

  it("coalesces concurrent bursts onto one SQL probe so unauthenticated floods cannot exhaust the pool", async () => {
    let release!: (rows: unknown[]) => void;
    mockExecProc.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = Promise.all([GET(), GET(), GET(), GET(), GET()]);
    expect(mockExecProc).toHaveBeenCalledTimes(1);
    release([{ RoleId: 1 }]);
    const responses = await pending;
    expect(responses.every((r) => r.status === 200)).toBe(true);

    // Subsequent call within the brief cooldown reuses cached status without hitting SQL again.
    const cached = await GET();
    expect(cached.status).toBe(200);
    expect(mockExecProc).toHaveBeenCalledTimes(1);
  });

  it("returns 503 with no error details when the DB probe fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockExecProc.mockRejectedValue(new Error("ECONNREFUSED localhost:1433"));
      const response = await GET();
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.json();
      expect(body).toEqual({ ok: false });
      expect(JSON.stringify(body)).not.toContain("1433");
      expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    } finally {
      errorSpy.mockRestore();
    }
  });
});
