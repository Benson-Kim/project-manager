import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getToken = vi.fn();
vi.mock("next-auth/jwt", () => ({ getToken: (...args: unknown[]) => getToken(...args) }));

const NOW = new Date("2026-11-04T12:00:00Z");
const nowSeconds = NOW.getTime() / 1000;

/**
 * Guardrail (ADR-0057): the proxy signs out a user idle past their own idle
 * sign-out time, as it does an expired cookie, so a page never renders for them.
 */
async function requestPage(
  url = "https://example.test/projects",
  cookieName = "authjs.session-token",
): Promise<Response> {
  const { proxy } = await import("../proxy");
  const request = new NextRequest(url);
  request.cookies.set(cookieName, "sealed");
  return proxy(request);
}

function appToken(fields: { idleTimeoutMinutes?: number; lastActiveAt?: number }) {
  return {
    iat: nowSeconds - 60,
    appToken: { userId: 1, mustChangePassword: false, ...fields },
  };
}

describe("proxy idle sign-out & security headers", () => {
  const origAuthUrl = process.env.AUTH_URL;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    delete process.env.AUTH_URL;
  });
  afterEach(() => {
    vi.useRealTimers();
    getToken.mockReset();
    if (origAuthUrl === undefined) delete process.env.AUTH_URL;
    else process.env.AUTH_URL = origAuthUrl;
  });

  it("redirects to /login?reason=expired, deletes session cookies, and prevents caching once idle", async () => {
    getToken.mockResolvedValue(
      appToken({ idleTimeoutMinutes: 15, lastActiveAt: nowSeconds - 15 * 60 - 1 }),
    );
    const response = await requestPage(
      "https://example.test/projects",
      "__Secure-authjs.session-token",
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.test/login?reason=expired");
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Secure-authjs.session-token=");
    expect(setCookie).toContain("Max-Age=0");
  });

  it("lets an active user through with no-store, private headers", async () => {
    getToken.mockResolvedValue(
      appToken({ idleTimeoutMinutes: 15, lastActiveAt: nowSeconds - 14 * 60 }),
    );
    const response = await requestPage();
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it("never signs out on idle when the user chose Never", async () => {
    getToken.mockResolvedValue(appToken({ idleTimeoutMinutes: 0, lastActiveAt: 0 }));
    const response = await requestPage();
    expect(response.headers.get("location")).toBeNull();
  });

  it("measures a token minted before idle sign-out from its iat, at the default time", async () => {
    getToken.mockResolvedValue({
      iat: nowSeconds - 8 * 60 * 60 - 1,
      appToken: { userId: 1, mustChangePassword: false },
    });
    const response = await requestPage();
    expect(response.headers.get("location")).toBe("https://example.test/login?reason=expired");
  });

  it("gates HSTS, upgrade-insecure-requests, and getToken secureCookie on AUTH_URL transport", async () => {
    getToken.mockResolvedValue(appToken({ idleTimeoutMinutes: 15, lastActiveAt: nowSeconds - 60 }));

    process.env.AUTH_URL = "http://127.0.0.1:4567";
    const httpRes = await requestPage("https://127.0.0.1:4567/projects");
    expect(httpRes.headers.get("strict-transport-security")).toBeNull();
    expect(httpRes.headers.get("content-security-policy")).not.toContain(
      "upgrade-insecure-requests",
    );
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ secureCookie: false }));

    process.env.AUTH_URL = "https://localhost:3000";
    const localHttpsRes = await requestPage("https://localhost:3000/projects");
    expect(localHttpsRes.headers.get("strict-transport-security")).toBeNull();
    expect(localHttpsRes.headers.get("content-security-policy")).not.toContain(
      "upgrade-insecure-requests",
    );
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ secureCookie: true }));

    process.env.AUTH_URL = "https://pm.example.com";
    const publicHttpsRes = await requestPage("http://internal-proxy:3000/projects");
    expect(publicHttpsRes.headers.get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    expect(publicHttpsRes.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests",
    );
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ secureCookie: true }));
  });
});
