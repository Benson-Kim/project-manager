import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnavailableError } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";

const mockGetSession = vi.hoisted(() => vi.fn());
const mockGetDueAlerts = vi.hoisted(() => vi.fn());
const mockLogRefusal = vi.hoisted(() => vi.fn());
const mockEvaluateWhenDue = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: mockGetSession },
}));

vi.mock("@/lib/refusal-log", () => ({
  logRefusal: mockLogRefusal,
}));

vi.mock("@/modules/escalations/evaluate-when-due", () => ({
  evaluateEscalationsWhenDue: mockEvaluateWhenDue,
}));

vi.mock("@/modules/todo-items/repository/todo-items", () => ({
  getDueAlerts: mockGetDueAlerts,
}));

import { GET } from "../route";
import type { NextRequest } from "next/server";

const request = (query = "") =>
  ({
    nextUrl: new URL(`http://localhost:3000/api/due-alerts${query}`),
  }) as unknown as NextRequest;

describe("GET /api/due-alerts", () => {
  const configuredReads = process.env.RATE_LIMIT_READS_PER_MINUTE;

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    mockGetSession.mockResolvedValue({ userId: 4, username: "contrib", role: "User" });
    mockGetDueAlerts.mockResolvedValue([]);
    mockEvaluateWhenDue.mockResolvedValue(undefined);
  });

  afterEach(() => {
    resetRateLimits();
    process.env.RATE_LIMIT_READS_PER_MINUTE = configuredReads;
    vi.restoreAllMocks();
  });

  it("answers 401 with no body data, reads nothing and logs one refusal", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET(request("?now=2026-12-01T09:00:00"));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mockGetDueAlerts).not.toHaveBeenCalled();
    expect(mockLogRefusal).toHaveBeenCalledExactlyOnceWith("due-alerts", "unauthenticated");
  });

  it("never puts the caller's query value in the refusal", async () => {
    mockGetSession.mockResolvedValue(null);

    await GET(request("?now=secret-looking-value"));

    expect(JSON.stringify(mockLogRefusal.mock.calls)).not.toContain("secret-looking-value");
  });

  it("returns the signed-in user's alerts and logs nothing", async () => {
    mockGetDueAlerts.mockResolvedValue([
      { TodoAlertId: 1, TodoItemId: 2, TodoItem: "Pay rent", RowVer: "AAAB" },
    ]);

    const res = await GET(request("?now=2026-12-01T09:00:00"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { todoAlertId: 1, todoItemId: 2, title: "Pay rent", rowVer: "AAAB" },
    ]);
    expect(mockGetDueAlerts).toHaveBeenCalledWith(4, expect.anything());
    expect(mockLogRefusal).not.toHaveBeenCalled();
  });

  it("wakes the escalation run for a signed-in poll, never for a refused one", async () => {
    await GET(request());
    expect(mockEvaluateWhenDue).toHaveBeenCalledTimes(1);

    mockEvaluateWhenDue.mockClear();
    mockGetSession.mockResolvedValue(null);
    await GET(request());
    expect(mockEvaluateWhenDue).not.toHaveBeenCalled();
  });

  it("answers an empty list, not an error, and logs sanitized reason when the read fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockGetDueAlerts.mockRejectedValue(new Error("db down"));

    const res = await GET(request());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(mockLogRefusal).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      "[due-alerts] failed:",
      expect.objectContaining({ reason: "db down", reference: expect.any(String) }),
    );
  });

  it("answers 503 without masking database outages as zero due alerts", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockGetDueAlerts.mockRejectedValue(new DatabaseUnavailableError());

    const res = await GET(request());

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("answers 429 with Retry-After when the user exceeds the read rate limit", async () => {
    process.env.RATE_LIMIT_READS_PER_MINUTE = "1";
    expect((await GET(request())).status).toBe(200);

    const limited = await GET(request());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(mockLogRefusal).toHaveBeenCalledWith("due-alerts", "rate-limited");
  });
});
