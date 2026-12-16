import { beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnavailableError } from "@/lib/errors";

const listWhiteboards = vi.fn();
const listDiagrams = vi.fn();
const listChecklists = vi.fn();
const listCanvases = vi.fn();
const readPageStickies = vi.fn();

vi.mock("@/modules/whiteboard/repository/whiteboards", () => ({
  listWhiteboards: (...args: unknown[]) => listWhiteboards(...args),
}));
vi.mock("@/modules/bpmn/repository/diagrams", () => ({
  listDiagrams: (...args: unknown[]) => listDiagrams(...args),
}));
vi.mock("@/modules/checklists/repository/checklists", () => ({
  listChecklists: (...args: unknown[]) => listChecklists(...args),
}));
vi.mock("@/modules/requirements/repository/canvases", () => ({
  listCanvases: (...args: unknown[]) => listCanvases(...args),
}));
vi.mock("@/modules/cross-links/server/page-stickies", () => ({
  readPageStickies: (...args: unknown[]) => readPageStickies(...args),
}));

import { resolveLayoutPageStickies } from "../resolve-page-stickies";

describe("resolveLayoutPageStickies", () => {
  beforeEach(() => {
    listWhiteboards.mockReset();
    listDiagrams.mockReset();
    listChecklists.mockReset();
    listCanvases.mockReset();
    readPageStickies.mockReset();
    readPageStickies.mockResolvedValue({ scopeKey: "k", links: [], notes: [] });
  });

  it("passes the default workspace entityId for whiteboard, bpmn, checklists, and canvas", async () => {
    listWhiteboards.mockResolvedValue([{ WhiteboardId: 11 }]);
    await resolveLayoutPageStickies("/projects/2/whiteboard", { userId: 7, role: "User" });
    expect(readPageStickies).toHaveBeenLastCalledWith(
      "/projects/2/whiteboard",
      { userId: 7, role: "User" },
      11,
    );

    listDiagrams.mockResolvedValue([{ BpmnDiagramId: 22 }]);
    await resolveLayoutPageStickies("/projects/2/bpmn", { userId: 7, role: "User" });
    expect(readPageStickies).toHaveBeenLastCalledWith(
      "/projects/2/bpmn",
      { userId: 7, role: "User" },
      22,
    );

    listChecklists.mockResolvedValue([{ ChecklistId: 33 }]);
    await resolveLayoutPageStickies("/projects/2/checklists", { userId: 7, role: "User" });
    expect(readPageStickies).toHaveBeenLastCalledWith(
      "/projects/2/checklists",
      { userId: 7, role: "User" },
      33,
    );

    listCanvases.mockResolvedValue([
      { RequirementCanvasId: 44, KeyDeliverableId: 10 },
      { RequirementCanvasId: 45, KeyDeliverableId: null },
    ]);
    await resolveLayoutPageStickies("/projects/2/deliverables/canvas?wbs=unfiled", {
      userId: 7,
      role: "User",
    });
    expect(readPageStickies).toHaveBeenLastCalledWith(
      "/projects/2/deliverables/canvas?wbs=unfiled",
      { userId: 7, role: "User" },
      45,
    );
  });

  it("skips extra repository lookups when the URL already specifies an entityId", async () => {
    await resolveLayoutPageStickies("/projects/2/bpmn?diagram=99", { userId: 7, role: "User" });
    expect(listDiagrams).not.toHaveBeenCalled();
    expect(readPageStickies).toHaveBeenCalledWith(
      "/projects/2/bpmn?diagram=99",
      { userId: 7, role: "User" },
      null,
    );
  });

  it("propagates database outages instead of masking them as null stickies", async () => {
    listWhiteboards.mockRejectedValue(new DatabaseUnavailableError());
    await expect(
      resolveLayoutPageStickies("/whiteboard", { userId: 7, role: "User" }),
    ).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});
