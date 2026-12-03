import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetSession = vi.hoisted(() => vi.fn());
const mockCan = vi.hoisted(() => vi.fn());
const mockTakeUserSlot = vi.hoisted(() => vi.fn());
const mockListCrossLinks = vi.hoisted(() => vi.fn());
const mockListPageNotes = vi.hoisted(() => vi.fn());
const mockLogRefusal = vi.hoisted(() => vi.fn());

vi.mock("@/lib/refusal-log", () => ({
  logRefusal: mockLogRefusal,
}));

vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: mockGetSession },
}));

vi.mock("@/lib/auth/rbac", () => ({
  can: mockCan,
}));

vi.mock("@/lib/rate-limit", () => ({
  takeUserSlot: mockTakeUserSlot,
}));

vi.mock("@/modules/cross-links/repository/cross-links", () => ({
  listCrossLinksForLocation: mockListCrossLinks,
}));

vi.mock("@/modules/cross-links/repository/page-notes", () => ({
  listPageNotesForLocation: mockListPageNotes,
}));

import { GET } from "@/app/api/cross-links/stickies/route";

const url = (query: string) =>
  new Request(`http://localhost:3000/api/cross-links/stickies?${query}`);

describe("GET /api/cross-links/stickies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ userId: 4, username: "contrib", role: "User" });
    mockCan.mockReturnValue(true);
    mockTakeUserSlot.mockReturnValue({ allowed: true });
    mockListCrossLinks.mockResolvedValue([]);
    mockListPageNotes.mockResolvedValue([]);
  });

  it("refuses an unsigned-in caller and reads nothing", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET(url("moduleKey=board&projectId=9&entityId=5"));

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(mockLogRefusal).toHaveBeenCalledExactlyOnceWith("stickies", "unauthenticated");
    expect(mockListCrossLinks).not.toHaveBeenCalled();
    expect(mockListPageNotes).not.toHaveBeenCalled();
  });

  it("refuses a role without cross-links:read and reads nothing", async () => {
    mockCan.mockReturnValue(false);

    const res = await GET(url("moduleKey=board&projectId=9&entityId=5"));

    expect(mockCan).toHaveBeenCalledWith("User", "cross-links:read");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(mockLogRefusal).toHaveBeenCalledExactlyOnceWith("stickies", "forbidden");
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("refuses a caller over their quota and reads nothing", async () => {
    mockTakeUserSlot.mockReturnValue({ allowed: false });

    const res = await GET(url("moduleKey=board&projectId=9&entityId=5"));

    expect(mockTakeUserSlot).toHaveBeenCalledWith("reads", 4);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(mockLogRefusal).toHaveBeenCalledExactlyOnceWith("stickies", "rate-limited");
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown module", "moduleKey=not-a-module&projectId=9&entityId=5"],
    ["no module at all", "projectId=9&entityId=5"],
    ["a non-numeric project", "moduleKey=board&projectId=nine&entityId=5"],
    ["a zero entity", "moduleKey=board&projectId=9&entityId=0"],
  ])("refuses %s and reads nothing", async (_label, query) => {
    const res = await GET(url(query));

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(mockLogRefusal).not.toHaveBeenCalled();
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("hands the actor's own id to both reads, so the procs decide project access", async () => {
    mockListCrossLinks.mockResolvedValue([{ crossLinkId: 11 }]);
    mockListPageNotes.mockResolvedValue([{ pageNoteId: 7 }]);

    const res = await GET(url("moduleKey=board&projectId=9&entityId=5"));

    const location = { moduleKey: "board", projectId: 9, entityId: 5 };
    expect(mockListCrossLinks).toHaveBeenCalledWith(location, 4);
    expect(mockListPageNotes).toHaveBeenCalledWith(location, 4);
    expect(res.status).toBe(200);
    expect(mockLogRefusal).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      ok: true,
      data: { links: [{ crossLinkId: 11 }], notes: [{ pageNoteId: 7 }] },
    });
  });

  it("treats a missing project or entity as the page-level location", async () => {
    const res = await GET(url("moduleKey=board"));

    expect(res.status).toBe(200);
    expect(mockListCrossLinks).toHaveBeenCalledWith(
      { moduleKey: "board", projectId: null, entityId: null },
      4,
    );
  });
});
