import { describe, expect, it, vi } from "vitest";
import {
  enrichRequestContext,
  getRequestContext,
  normalizeRequestId,
  resolveRequestId,
  runWithRequestContext,
  setRequestHeaderReader,
  withRequestContext,
} from "../request-context";
import { logTelemetry } from "../telemetry";

describe("request-context & telemetry", () => {
  it("normalizes safe correlation IDs and rejects control characters", () => {
    expect(normalizeRequestId("req-abc_123.xyz")).toBe("req-abc_123.xyz");
    expect(normalizeRequestId("short")).toBeUndefined();
    expect(normalizeRequestId("bad\nid-value-1234")).toBeUndefined();
    expect(normalizeRequestId(null)).toBeUndefined();
  });

  it("propagates correlation context across awaits and attaches it to structured telemetry", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(getRequestContext()).toBeUndefined();
      await runWithRequestContext({ requestId: "req-corr-1234", userId: 7 }, async () => {
        await Promise.resolve();
        logTelemetry("warn", "db.slow_query", {
          proc: "usp_Project_List\nFAKE",
          durationMs: 612,
          secretHeader: "Bearer abcdef1234567890",
        });
      });
      expect(warn).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(warn.mock.calls[0]![0] as string) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        level: "warn",
        event: "db.slow_query",
        requestId: "req-corr-1234",
        userId: 7,
        proc: "usp_Project_List\\nFAKE",
        durationMs: 612,
        secretHeader: "Bearer [REDACTED]",
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("binds route requests with withRequestContext, enriches userId, and falls back to headerReader", async () => {
    await withRequestContext(
      {
        headers: new Headers({ "x-request-id": "req-route-9999" }),
        url: "https://example.test/api/health?verbose=1",
      },
      async () => {
        expect(getRequestContext()).toEqual({
          requestId: "req-route-9999",
          path: "/api/health",
        });
        enrichRequestContext({ userId: 42 });
        expect(getRequestContext()).toEqual({
          requestId: "req-route-9999",
          path: "/api/health",
          userId: 42,
        });
        expect(await resolveRequestId()).toBe("req-route-9999");

        // Nested withRequestContext keeps the outer context instead of minting a new ID.
        await withRequestContext(undefined, async () => {
          expect(getRequestContext()?.requestId).toBe("req-route-9999");
        });
      },
    );

    setRequestHeaderReader(async () => new Headers({ "x-request-id": "req-hdr-fallback" }));
    try {
      expect(await resolveRequestId()).toBe("req-hdr-fallback");
      setRequestHeaderReader(async () => {
        throw new Error("outside request");
      });
      expect(await resolveRequestId()).toBeUndefined();
    } finally {
      setRequestHeaderReader(undefined);
    }
  });
});
