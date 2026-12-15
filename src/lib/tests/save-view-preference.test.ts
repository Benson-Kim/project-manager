import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "../rate-limit";

const mockGetSession = vi.fn();
const mockCookiesGet = vi.fn();
const mockCookiesSet = vi.fn();
const mockHeadersGet = vi.fn();
const mockGetViewPreference = vi.fn();
const mockSetViewPreference = vi.fn();
const mockSetListLayout = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: mockCookiesGet,
    set: mockCookiesSet,
  }),
  headers: async () => ({
    get: mockHeadersGet,
  }),
}));

vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: (...args: unknown[]) => mockGetSession(...args) },
}));

vi.mock("@/lib/repositories/view-preference", () => ({
  getViewPreference: (...args: unknown[]) => mockGetViewPreference(...args),
  setViewPreference: (...args: unknown[]) => mockSetViewPreference(...args),
  setListLayout: (...args: unknown[]) => mockSetListLayout(...args),
}));

import { saveListLayout, saveViewPreference } from "@/components/ui/data-view/save-view-preference";
import { resolveViewPreference } from "@/lib/repositories/view-preference-server";

describe("data-view preference server boundary", () => {
  const origActionsLimit = process.env.RATE_LIMIT_ACTIONS_PER_MINUTE;
  const origAuthUrl = process.env.AUTH_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    delete process.env.AUTH_URL;
    mockGetSession.mockResolvedValue({ userId: 7, username: "pm", role: "User" });
    mockGetViewPreference.mockResolvedValue(null);
    mockSetViewPreference.mockResolvedValue(undefined);
    mockSetListLayout.mockResolvedValue(undefined);
  });

  afterEach(() => {
    resetRateLimits();
    process.env.RATE_LIMIT_ACTIONS_PER_MINUTE = origActionsLimit;
    if (origAuthUrl === undefined) delete process.env.AUTH_URL;
    else process.env.AUTH_URL = origAuthUrl;
  });

  it("saveViewPreference refuses unauthenticated callers before touching cookies or DB", async () => {
    mockGetSession.mockResolvedValue(null);
    await saveViewPreference({ moduleKey: "projects", viewMode: "list" });
    expect(mockCookiesSet).not.toHaveBeenCalled();
    expect(mockSetViewPreference).not.toHaveBeenCalled();
  });

  it("saveViewPreference refuses unknown moduleKey and invalid viewMode", async () => {
    await saveViewPreference({ moduleKey: "../../evil\r\nSet-Cookie: a=b", viewMode: "list" });
    await saveViewPreference({ moduleKey: "projects", viewMode: "table" });
    expect(mockCookiesSet).not.toHaveBeenCalled();
    expect(mockSetViewPreference).not.toHaveBeenCalled();
  });

  it("saveViewPreference writes HttpOnly Lax cookie (and secure when AUTH_URL is https) + persists DB", async () => {
    process.env.AUTH_URL = "https://pm.example.com";
    await saveViewPreference({ moduleKey: "projects", viewMode: "list" });
    expect(mockCookiesSet).toHaveBeenCalledWith("view:projects", "list", {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
    });
    expect(mockSetViewPreference).toHaveBeenCalledWith(7, "projects", "list");
  });

  it("saveViewPreference enforces per-user action rate limiting", async () => {
    process.env.RATE_LIMIT_ACTIONS_PER_MINUTE = "1";
    await saveViewPreference({ moduleKey: "projects", viewMode: "list" });
    await saveViewPreference({ moduleKey: "projects", viewMode: "grid" });
    expect(mockCookiesSet).toHaveBeenCalledTimes(1);
    expect(mockSetViewPreference).toHaveBeenCalledTimes(1);
  });

  it("saveListLayout authenticates, allowlists moduleKey, and rate limits", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    expect(await saveListLayout({ moduleKey: "projects", layout: null })).toBe(false);
    expect(mockSetListLayout).not.toHaveBeenCalled();

    expect(await saveListLayout({ moduleKey: "not-a-module", layout: null })).toBe(false);
    expect(mockSetListLayout).not.toHaveBeenCalled();

    process.env.RATE_LIMIT_ACTIONS_PER_MINUTE = "1";
    expect(await saveListLayout({ moduleKey: "projects", layout: null })).toBe(true);
    expect(mockSetListLayout).toHaveBeenCalledWith(7, "projects", null);
    expect(await saveListLayout({ moduleKey: "projects", layout: null })).toBe(false);
  });

  it("resolveViewPreference rejects invalid keys, prefers DB for signed-in users, and falls back to cookie/grid", async () => {
    expect(await resolveViewPreference("bad-module" as never)).toBe("grid");
    expect(mockGetSession).not.toHaveBeenCalled();

    mockGetViewPreference.mockResolvedValueOnce("list");
    expect(await resolveViewPreference("projects")).toBe("list");

    mockGetViewPreference.mockRejectedValueOnce(new Error("db down"));
    mockCookiesGet.mockReturnValueOnce({ value: "list" });
    expect(await resolveViewPreference("projects")).toBe("list");

    mockGetSession.mockResolvedValueOnce(null);
    mockCookiesGet.mockReturnValueOnce(undefined);
    expect(await resolveViewPreference("projects")).toBe("grid");
  });
});
