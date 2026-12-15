import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const signedIn = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: () => Promise.resolve(signedIn.session) },
}));

const slot = vi.hoisted(() => ({ allowed: true }));
const takeUserSlot = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rate-limit", () => ({ takeUserSlot }));

const logRefusal = vi.hoisted(() => vi.fn());
vi.mock("@/lib/refusal-log", () => ({ logRefusal }));

const finishCalendarConnect = vi.hoisted(() => vi.fn());
vi.mock("@/modules/calendar-sync/finish-connect", () => ({ finishCalendarConnect }));

import { PENDING_COOKIE } from "@/modules/calendar-sync/two-way/pending-authorization";
import { GET } from "../route";

const BASE = "https://pm.example.com/api/calendar-sync/callback";

function callback(query: string, cookie?: string) {
  return new NextRequest(`${BASE}${query}`, {
    headers: cookie ? { cookie: `${PENDING_COOKIE}=${cookie}` } : {},
  });
}

function expectCookieCleared(response: Response) {
  const header = response.headers.get("set-cookie") ?? "";
  expect(header).toContain(`${PENDING_COOKIE}=;`);
  expect(header).toContain("Path=/");
  expect(header).toMatch(/Max-Age=0/i);
}

beforeEach(() => {
  vi.clearAllMocks();
  signedIn.session = { userId: 3, username: "pat", role: "User" };
  slot.allowed = true;
  takeUserSlot.mockImplementation(() =>
    slot.allowed ? { allowed: true } : { allowed: false, retryAfterSeconds: 30 },
  );
  finishCalendarConnect.mockResolvedValue("connected");
});

afterEach(() => vi.restoreAllMocks());

describe("GET /api/calendar-sync/callback", () => {
  it("hands the returned values and the sign-in cookie over, then sends the browser to the calendar card", async () => {
    const cookie = randomBytes(24).toString("base64url");
    const response = await GET(callback("?code=abc&state=xyz", cookie));

    expect(finishCalendarConnect).toHaveBeenCalledWith(
      3,
      { cookie, state: "xyz", code: "abc", error: null },
      expect.objectContaining({ now: expect.any(Number) }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "/settings?calendar=connected#settings-calendar-sync",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectCookieCleared(response);
  });

  it("passes the provider's refusal through", async () => {
    finishCalendarConnect.mockResolvedValue("refused");
    const response = await GET(callback("?error=access_denied&state=xyz"));
    expect(finishCalendarConnect.mock.calls[0][1]).toMatchObject({
      error: "access_denied",
      code: null,
    });
    expect(response.headers.get("location")).toBe(
      "/settings?calendar=refused#settings-calendar-sync",
    );
  });

  it("sends a signed-out browser to sign in and finishes nothing", async () => {
    signedIn.session = null;
    const response = await GET(callback("?code=abc&state=xyz"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
    expect(finishCalendarConnect).not.toHaveBeenCalled();
    expect(logRefusal).toHaveBeenCalledWith("calendar-sync-callback", "unauthenticated");
    expectCookieCleared(response);
  });

  it("counts against the person's action quota and stops when it is spent", async () => {
    slot.allowed = false;
    const response = await GET(callback("?code=abc&state=xyz"));
    expect(takeUserSlot).toHaveBeenCalledWith("actions", 3);
    expect(finishCalendarConnect).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBe(
      "/settings?calendar=unavailable#settings-calendar-sync",
    );
    expect(logRefusal).toHaveBeenCalledWith("calendar-sync-callback", "rate-limited");
  });

  it("logs an unexpected failure with a reference and nothing the provider returned", async () => {
    const code = randomBytes(24).toString("base64url");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    finishCalendarConnect.mockRejectedValue(new Error("database down"));

    const response = await GET(callback(`?code=${code}&state=xyz`));

    expect(response.headers.get("location")).toBe(
      "/settings?calendar=unavailable#settings-calendar-sync",
    );
    expectCookieCleared(response);
    expect(error).toHaveBeenCalledWith(
      "[calendar-sync-callback] failed:",
      expect.objectContaining({ reference: expect.stringMatching(/^[0-9a-f]{8}$/) }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(code);
  });

  it("never sends the browser anywhere but this app's own pages", async () => {
    for (const outcome of ["connected", "refused", "expired", "unavailable", "not-set-up"]) {
      finishCalendarConnect.mockResolvedValue(outcome);
      const response = await GET(callback("?code=abc&state=xyz&redirect=https://evil.example"));
      expect(response.headers.get("location")).toMatch(/^\/settings\?calendar=[a-z-]+#/);
    }
  });
});
