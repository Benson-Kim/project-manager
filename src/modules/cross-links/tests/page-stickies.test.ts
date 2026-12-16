import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCan = vi.hoisted(() => vi.fn());
const mockListCrossLinks = vi.hoisted(() => vi.fn());
const mockListPageNotes = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/rbac", () => ({ can: mockCan }));

vi.mock("@/modules/cross-links/repository/cross-links", () => ({
  listCrossLinksForLocation: mockListCrossLinks,
}));

vi.mock("@/modules/cross-links/repository/page-notes", () => ({
  listPageNotesForLocation: mockListPageNotes,
}));

import { readPageStickies } from "@/modules/cross-links/server/page-stickies";
import { splitHref } from "@/modules/cross-links/schemas/location";

const session = { userId: 7, role: "User" } as const;

describe("readPageStickies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCan.mockReturnValue(true);
    mockListCrossLinks.mockResolvedValue([]);
    mockListPageNotes.mockResolvedValue([]);
  });

  it("reads the screen the address names, under the actor's own id", async () => {
    const preload = await readPageStickies("/projects/3/requirements?id=12", session);

    expect(preload?.scopeKey).toBe("requirements:3:none");
    expect(mockListCrossLinks).toHaveBeenCalledWith(
      { moduleKey: "requirements", projectId: 3, entityId: null },
      7,
    );
    expect(mockListPageNotes).toHaveBeenCalledWith(
      { moduleKey: "requirements", projectId: 3, entityId: null },
      7,
    );
  });

  it("keeps the open item of a workspace screen apart", async () => {
    const preload = await readPageStickies("/projects/3/notes/9", session);

    expect(preload?.scopeKey).toBe("note:3:9");
    expect(mockListPageNotes).toHaveBeenCalledWith(
      { moduleKey: "note", projectId: 3, entityId: 9 },
      7,
    );
  });

  it("forwards defaultEntityId for workspace screens that default server-side without an ID in the URL", async () => {
    const preload = await readPageStickies("/projects/3/whiteboard", session, 42);

    expect(preload?.scopeKey).toBe("whiteboard:3:42");
    expect(mockListCrossLinks).toHaveBeenCalledWith(
      { moduleKey: "whiteboard", projectId: 3, entityId: 42 },
      7,
    );
    expect(mockListPageNotes).toHaveBeenCalledWith(
      { moduleKey: "whiteboard", projectId: 3, entityId: 42 },
      7,
    );
  });

  it("reads nothing without a session, without the role, or off an unlisted screen", async () => {
    expect(await readPageStickies("/projects/3/requirements", null)).toBeNull();

    mockCan.mockReturnValue(false);
    expect(await readPageStickies("/projects/3/requirements", session)).toBeNull();

    mockCan.mockReturnValue(true);
    expect(await readPageStickies("/settings", session)).toBeNull();
    expect(await readPageStickies(null, session)).toBeNull();
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("hands the page no stickies rather than failing when the read does", async () => {
    mockListPageNotes.mockRejectedValue(new Error("db down"));

    expect(await readPageStickies("/projects/3/requirements", session)).toBeNull();
  });
});

describe("splitHref", () => {
  it("writes a query the one way the browser writes it", () => {
    expect(splitHref("/projects/3/requirements")).toEqual({
      pathname: "/projects/3/requirements",
      search: "",
    });
    expect(splitHref("/projects/3/requirements?id=12&q=a%20b")).toEqual({
      pathname: "/projects/3/requirements",
      search: "id=12&q=a+b",
    });
  });
});
