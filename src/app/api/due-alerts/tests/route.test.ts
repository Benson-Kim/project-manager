import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetSession = vi.hoisted(() => vi.fn());
const mockGetDueAlerts = vi.hoisted(() => vi.fn());
const mockLogRefusal = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: mockGetSession },
}));

vi.mock("@/lib/refusal-log", () => ({
  logRefusal: mockLogRefusal,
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
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ userId: 4, username: "contrib", role: "User" });
    mockGetDueAlerts.mockResolvedValue([]);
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

  it("answers an empty list, not an error, when the read fails", async () => {
    mockGetDueAlerts.mockRejectedValue(new Error("db down"));

    const res = await GET(request());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(mockLogRefusal).not.toHaveBeenCalled();
  });
});
