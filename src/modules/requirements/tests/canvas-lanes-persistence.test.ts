import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const revalidatePath = vi.fn();
const updateTag = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  updateTag: (...args: unknown[]) => updateTag(...args),
}));

let session: Session | null = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: async () => {
      if (!session) {
        const { AppError } = await import("@/lib/errors");
        throw new AppError("UNAUTHENTICATED", "Sign in to continue");
      }
      return session;
    },
  },
}));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import { setCanvasLanesAction } from "../actions";
import { setCanvasLanes } from "../repository/canvases";
import type { SetCanvasLanesInput } from "../schemas/canvas";

const lanes: NonNullable<SetCanvasLanesInput["lanes"]> = {
  lanes: [
    { id: "lane-1", name: "Billing" },
    { id: "lane-2", name: "Reports" },
  ],
  assignment: { "Requirement:1": "lane-1", "Wbs:5": "lane-1", "Requirement:2": "lane-2" },
  issued: 2,
};

const sent = () => execProc.mock.calls[0] as [string, Record<string, unknown>];

describe("setCanvasLanes", () => {
  beforeEach(() => {
    execProc.mockReset();
    execProc.mockResolvedValue([{ ProjectId: 5, RowVer: "42" }]);
  });

  it("sends the lanes as one document with the RowVer they were read at", async () => {
    await setCanvasLanes({ canvasId: 3, rowVer: 41, lanes }, 9);
    const [proc, params] = sent();
    expect(proc).toBe("usp_RequirementCanvas_SetLanes");
    expect(params).toEqual({
      RequirementCanvasId: 3,
      LanesJson: JSON.stringify(lanes),
      RowVer: 41,
      ActorUserId: 9,
    });
  });

  it("sends NULL to take the canvas out of swim lane mode", async () => {
    await setCanvasLanes({ canvasId: 3, rowVer: 41, lanes: null }, 9);
    expect(sent()[1].LanesJson).toBeNull();
  });

  it("answers the project and the new RowVer as numbers", async () => {
    await expect(setCanvasLanes({ canvasId: 3, rowVer: 41, lanes }, 9)).resolves.toEqual({
      projectId: 5,
      rowVer: 42,
    });
  });

  it("fails loudly when the proc answers nothing, rather than reporting a RowVer it never saw", async () => {
    execProc.mockResolvedValue([]);
    await expect(setCanvasLanes({ canvasId: 3, rowVer: 41, lanes }, 9)).rejects.toThrow();
    execProc.mockResolvedValue([{ ProjectId: 5 }]);
    await expect(setCanvasLanes({ canvasId: 3, rowVer: 41, lanes }, 9)).rejects.toThrow();
  });
});

describe("setCanvasLanesAction", () => {
  const input = { canvasId: 3, rowVer: 41, lanes };

  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    execProc.mockResolvedValue([{ ProjectId: 5, RowVer: "42" }]);
    revalidatePath.mockClear();
    updateTag.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("answers the new RowVer, and nothing of the project", async () => {
    const result = await setCanvasLanesAction(input);
    expect(result).toEqual({ ok: true, data: { rowVer: 42 } });
    expect(sent()[1]).toMatchObject({ RequirementCanvasId: 3, RowVer: 41, ActorUserId: 7 });
  });

  it("revalidates the canvas page, so a rename after a lane change reads a fresh RowVer", async () => {
    await setCanvasLanesAction(input);
    expect(revalidatePath).toHaveBeenCalledWith("/projects/[id]/deliverables/canvas", "page");
  });

  it("clears the lanes on an explicit null", async () => {
    const result = await setCanvasLanesAction({ ...input, lanes: null });
    expect(result.ok).toBe(true);
    expect(sent()[1].LanesJson).toBeNull();
  });

  it("refuses lanes it cannot trust before anything reaches the database", async () => {
    const bad = { ...input, lanes: { ...lanes, assignment: { "Requirement:1": "lane-9" } } };
    const result = await setCanvasLanesAction(bad);
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(execProc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses an omitted lanes instead of reading it as leaving swim lane mode", async () => {
    const result = await setCanvasLanesAction({ canvasId: 3, rowVer: 41 });
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(execProc).not.toHaveBeenCalled();
  });

  it("maps a stale RowVer to a conflict and revalidates nothing", async () => {
    execProc.mockRejectedValue(new AppError("CONFLICT", "Canvas was modified by someone else"));
    const result = await setCanvasLanesAction(input);
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("maps a refusal by the proc to forbidden and a rejected shape to validation", async () => {
    execProc.mockRejectedValueOnce(new AppError("FORBIDDEN_ROW", "No access"));
    expect(await setCanvasLanesAction(input)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN_ROW" },
    });
    execProc.mockRejectedValueOnce(new AppError("VALIDATION", "Lanes must be a JSON object"));
    expect(await setCanvasLanesAction(input)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
  });

  it("needs a signed-in user", async () => {
    session = null;
    const result = await setCanvasLanesAction(input);
    expect(result).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(execProc).not.toHaveBeenCalled();
  });
});
