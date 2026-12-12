import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

let session: Session | null;
let mustChangePassword = false;
const getSessionSpy = vi.fn((opts?: { allowMustChangePassword?: boolean }) =>
  Promise.resolve(mustChangePassword && !opts?.allowMustChangePassword ? null : session),
);

vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: (...args: [{ allowMustChangePassword?: boolean }?]) => getSessionSpy(...args),
  },
}));
vi.mock("@/lib/db", () => ({ execProc: vi.fn() }));

import { uploadsEnabled } from "@/lib/env";
import { freeBytes } from "@/lib/files/store";
import { AppError, type AppErrorCode } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";
import { downloadDeps, uploadDeps } from "../handlers/deps";
import { fileRoute } from "../handlers/file-route";
import { getFileSession } from "../handlers/session";
import { failFromAppError } from "../handlers/upload";

describe("getFileSession: the proxy's rules for routes outside it (ADR-0026 §3)", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    mustChangePassword = false;
    getSessionSpy.mockClear();
  });

  it("returns the session via auth.getSession() without opting into mustChangePassword", async () => {
    expect(await getFileSession()).toEqual(session);
    expect(getSessionSpy).toHaveBeenCalledWith();
  });

  it("is null when signed out", async () => {
    session = null;
    expect(await getFileSession()).toBeNull();
  });

  it("is null while the account must still change its password", async () => {
    mustChangePassword = true;
    expect(await getFileSession()).toBeNull();
  });
});

describe("fileRoute: the proxy's gate for every /api/files route (ADR-0026 §3)", () => {
  const ORIGIN = "http://127.0.0.1:3000";
  const handler = vi.fn((_req: Request, s: Session, ctx: { id: string }) =>
    Promise.resolve(new Response(`${s.userId}:${ctx.id}`)),
  );
  const route = fileRoute(handler);
  const request = (method: string, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}/api/files`, {
      method,
      headers: { host: "127.0.0.1:3000", ...headers },
    });
  const sameOrigin = { origin: ORIGIN, "sec-fetch-site": "same-origin" };

  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    mustChangePassword = false;
    getSessionSpy.mockClear();
    handler.mockClear();
  });

  it("runs the handler with the session and the route context", async () => {
    const res = await route(request("POST", sameOrigin), { id: "5" });
    expect(await res.text()).toBe("7:5");
  });

  it.each([
    [
      "a cross-site POST",
      "POST",
      { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    ],
    ["a foreign Origin", "POST", { origin: "https://evil.example" }],
    ["a cross-site DELETE", "DELETE", { "sec-fetch-site": "cross-site" }],
  ])("refuses %s (403) before the session", async (_l, method, headers) => {
    session = null; // would be 401 if the session were checked first
    const res = await route(request(method, headers), { id: "5" });
    expect(res.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets a GET through without Origin (a download link)", async () => {
    expect((await route(request("GET"), { id: "5" })).status).toBe(200);
  });

  it.each([
    ["signed out", () => (session = null)],
    ["the password must still change", () => (mustChangePassword = true)],
  ])("answers 401 when %s, without running the handler", async (_l, arrange) => {
    arrange();
    const res = await route(request("GET"), { id: "5" });
    expect(res.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("enforces per-user upload/download rate limits (429 + Retry-After) after session and before handler", async () => {
    vi.stubEnv("RATE_LIMIT_UPLOADS_PER_MINUTE", "1");
    vi.stubEnv("RATE_LIMIT_DOWNLOADS_PER_MINUTE", "1");
    try {
      expect((await route(request("POST", sameOrigin), { id: "5" })).status).toBe(200);
      const blockedPost = await route(request("POST", sameOrigin), { id: "5" });
      expect(blockedPost.status).toBe(429);
      expect(Number(blockedPost.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

      expect((await route(request("GET"), { id: "5" })).status).toBe(200);
      const blockedGet = await route(request("GET"), { id: "5" });
      expect(blockedGet.status).toBe(429);
      expect(handler).toHaveBeenCalledTimes(2);
    } finally {
      resetRateLimits();
      vi.unstubAllEnvs();
    }
  });
});

describe("failFromAppError: proc errors → HTTP", () => {
  it.each([
    ["NOT_FOUND", 404, "NOT_FOUND"],
    ["FORBIDDEN_ROW", 404, "NOT_FOUND"],
    ["QUOTA_EXCEEDED", 422, "QUOTA_EXCEEDED"],
    ["VALIDATION", 400, "VALIDATION"],
    ["CONFLICT", 409, "CONFLICT"],
    ["UNAUTHENTICATED", 401, "UNAUTHENTICATED"],
    ["FORBIDDEN", 403, "FORBIDDEN"],
    ["DUPLICATE", 500, "INTERNAL"],
    ["INTERNAL", 500, "INTERNAL"],
  ] as const)("%s → %d %s", async (code, status, answered) => {
    const res = failFromAppError(new AppError(code as AppErrorCode, "detail from the proc"));
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body.error.code).toBe(answered);
    expect(body.error.message).not.toContain("detail from the proc");
  });
});

describe("route wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the quota and the free-space floor from the environment, in bytes", () => {
    vi.stubEnv("UPLOADS_QUOTA_MB_PER_PROJECT", "3");
    vi.stubEnv("UPLOADS_MIN_FREE_MB", "5");
    expect(uploadDeps.quotaBytes()).toBe(3 * 1024 * 1024);
    expect(uploadDeps.minFreeBytes()).toBe(5 * 1024 * 1024);
    expect(uploadDeps.freeBytes).toBe(freeBytes);
    expect(uploadDeps.uploadsEnabled).toBe(uploadsEnabled);
    expect(downloadDeps.getFile).toBeTypeOf("function");
  });
});
