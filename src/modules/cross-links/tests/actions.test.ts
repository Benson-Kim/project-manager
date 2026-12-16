import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";

const mockExecProc = vi.hoisted(() => vi.fn());
const mockRequireSession = vi.hoisted(() => vi.fn());
const mockGetSession = vi.hoisted(() => vi.fn());
const mockRefuseIfReadOnly = vi.hoisted(() => vi.fn());
const mockRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  return {
    ...actual,
    execProc: mockExecProc,
  };
});

vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: mockGetSession,
    requireSession: mockRequireSession,
  },
}));

vi.mock("@/lib/licence/write-check", () => ({
  refuseIfReadOnly: mockRefuseIfReadOnly,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

import {
  createCrossLinkAction,
  createPageNoteAction,
  deleteCrossLinkAction,
  listLocationStickiesAction,
  updateCrossLinkAction,
  updatePageNoteAction,
} from "../actions";

const SAMPLE_LINK_ROW = {
  CrossLinkId: 11,
  Side: "A",
  EndAModule: "board",
  EndAProjectId: 9,
  EndAEntityId: 5,
  EndASubEntityId: null,
  EndAAnchorKind: "page",
  EndAAnchorKey: null,
  EndALabel: "Sprint board",
  EndBModule: "decisions",
  EndBProjectId: 2,
  EndBEntityId: 33,
  EndBSubEntityId: null,
  EndBAnchorKind: "record",
  EndBAnchorKey: "row:33",
  EndBLabel: "Decision 33",
  EndAPosX: 120,
  EndAPosY: 64,
  EndBPosX: 300,
  EndBPosY: 20,
  LinkTitle: "Follow-up",
  NoteText: null,
  Color: "sky",
  CreatedBy: 4,
  CreatedAtUtc: "2026-11-27T09:00:00Z",
  UpdatedAtUtc: null,
  RowVer: 3,
};

const SAMPLE_NOTE_ROW = {
  PageNoteId: 21,
  ModuleKey: "board",
  ProjectId: 9,
  EntityId: 5,
  SubEntityId: null,
  AnchorKind: "page",
  AnchorKey: null,
  AnchorLabel: "Sprint board",
  Body: "Review blockers at 10am",
  Color: "yellow",
  PosX: 24,
  PosY: 24,
  CreatedBy: 4,
  CreatedAtUtc: "2026-11-27T09:05:00Z",
  UpdatedAtUtc: null,
  RowVer: 1,
};

describe("cross-links server actions, repository parameter whitelists, and licence policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    mockGetSession.mockResolvedValue({ userId: 4, role: "User", username: "contrib" });
    mockRequireSession.mockResolvedValue({ userId: 4, role: "User", username: "contrib" });
    mockRefuseIfReadOnly.mockResolvedValue(false);
  });

  it("allows listLocationStickiesAction in read-only licence mode and heals hrefs with live project ids", async () => {
    mockRefuseIfReadOnly.mockResolvedValue(true);
    mockExecProc.mockImplementation(async (proc: string) => {
      if (proc === "usp_CrossLink_ListForLocation") return [SAMPLE_LINK_ROW];
      if (proc === "usp_PageNote_ListForLocation") return [SAMPLE_NOTE_ROW];
      return [];
    });

    const res = await listLocationStickiesAction({
      moduleKey: "board",
      projectId: 9,
      entityId: 5,
    });

    expect(mockRefuseIfReadOnly).not.toHaveBeenCalled();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.links[0]?.endA.href).toBe("/projects/9/boards/5");
    expect(res.data.links[0]?.endB.href).toBe("/projects/2/decisions?id=33#cl-row:33");
    expect(res.data.links[0]?.there.href).toBe("/projects/2/decisions?id=33#cl-row:33");
    expect(res.data.notes[0]?.href).toBe("/projects/9/boards/5");
  });

  it("calls usp_CrossLink_Create with exact named parameters and revalidates both live endpoints", async () => {
    mockExecProc.mockResolvedValue([SAMPLE_LINK_ROW]);

    const res = await createCrossLinkAction({
      endA: {
        moduleKey: "board",
        projectId: 2,
        entityId: 5,
        subEntityId: null,
        anchorKind: "page",
        anchorKey: null,
        label: "Sprint board",
        posX: 120,
        posY: 64,
      },
      endB: {
        moduleKey: "decisions",
        projectId: 2,
        entityId: 33,
        subEntityId: null,
        anchorKind: "record",
        anchorKey: "row:33",
        label: "Decision 33",
        posX: 300,
        posY: 20,
      },
      linkTitle: "Follow-up",
      noteText: null,
      color: "sky",
    });

    expect(mockRefuseIfReadOnly).toHaveBeenCalledTimes(1);
    expect(mockExecProc).toHaveBeenCalledWith("usp_CrossLink_Create", {
      EndAModule: "board",
      EndAProjectId: 2,
      EndAEntityId: 5,
      EndASubEntityId: null,
      EndAAnchorKind: "page",
      EndAAnchorKey: null,
      EndALabel: "Sprint board",
      EndBModule: "decisions",
      EndBProjectId: 2,
      EndBEntityId: 33,
      EndBSubEntityId: null,
      EndBAnchorKind: "record",
      EndBAnchorKey: "row:33",
      EndBLabel: "Decision 33",
      LinkTitle: "Follow-up",
      NoteText: null,
      Color: "sky",
      EndAPosX: 120,
      EndAPosY: 64,
      EndBPosX: 300,
      EndBPosY: 20,
      EndAQuote: null,
      EndAQuotePrefix: null,
      EndAQuoteSuffix: null,
      EndBQuote: null,
      EndBQuotePrefix: null,
      EndBQuoteSuffix: null,
      ActorUserId: 4,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/projects/9/boards/5");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/projects/2/decisions");
    expect(res.ok).toBe(true);
  });

  it("sends each end's passage, and reads it back with each end's hidden state", async () => {
    mockExecProc.mockResolvedValue([
      {
        ...SAMPLE_LINK_ROW,
        EndBQuote: "include the archive folder",
        EndBQuotePrefix: "Ondisk,",
        EndBQuoteSuffix: ".Later",
        EndAHidden: true,
        EndBHidden: false,
      },
    ]);
    const res = await createCrossLinkAction({
      endA: {
        moduleKey: "board",
        projectId: 2,
        entityId: 5,
        subEntityId: null,
        anchorKind: "page",
        anchorKey: null,
        label: "Sprint board",
      },
      endB: {
        moduleKey: "decisions",
        projectId: 2,
        entityId: 33,
        subEntityId: null,
        anchorKind: "record",
        anchorKey: "row:33",
        label: "Decision 33",
        passage: { exact: " include the\n archive folder ", prefix: "On disk,", suffix: ". Later" },
      },
      linkTitle: "Archive",
      noteText: null,
      color: "green",
    });
    expect(mockExecProc).toHaveBeenCalledWith(
      "usp_CrossLink_Create",
      expect.objectContaining({
        EndAQuote: null,
        EndBQuote: "include the archive folder",
        EndBQuotePrefix: "Ondisk,",
        EndBQuoteSuffix: ".Later",
      }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.endA.hidden).toBe(true);
    expect(res.data.endA.passage).toBeNull();
    expect(res.data.endB.passage).toEqual({
      exact: "include the archive folder",
      prefix: "Ondisk,",
      suffix: ".Later",
    });
  });

  it("keeps how far a note was dragged from its words, on the end it was dragged at", async () => {
    mockExecProc.mockResolvedValue([
      { ...SAMPLE_LINK_ROW, EndBQuote: "the archive folder", EndBWordsX: -30, EndBWordsY: 45 },
    ]);
    const moved = await updateCrossLinkAction({
      crossLinkId: 11,
      linkTitle: "Follow-up",
      noteText: null,
      color: "sky",
      side: "B",
      posX: 50,
      posY: 60,
      fromWords: { x: -30, y: 45 },
      rowVer: 3,
    });
    expect(mockExecProc).toHaveBeenCalledWith(
      "usp_CrossLink_Update",
      expect.objectContaining({ Side: "B", PosX: 50, PosY: 60, WordsX: -30, WordsY: 45 }),
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.data.endB.fromWords).toEqual({ x: -30, y: 45 });
    expect(moved.data.endA.fromWords).toBeNull();
  });

  it("hides one end of a link, and refuses to hide without saying which end", async () => {
    mockExecProc.mockResolvedValue([SAMPLE_LINK_ROW]);
    const hidden = await updateCrossLinkAction({
      crossLinkId: 11,
      linkTitle: "Follow-up",
      noteText: null,
      color: "sky",
      side: "B",
      hidden: true,
      rowVer: 3,
    });
    expect(hidden.ok).toBe(true);
    expect(mockExecProc).toHaveBeenCalledWith(
      "usp_CrossLink_Update",
      expect.objectContaining({ Side: "B", Hidden: true }),
    );
    mockExecProc.mockClear();
    const noSide = await updateCrossLinkAction({
      crossLinkId: 11,
      linkTitle: "Follow-up",
      noteText: null,
      color: "sky",
      hidden: true,
      rowVer: 3,
    });
    expect(noSide.ok).toBe(false);
    expect(mockExecProc).not.toHaveBeenCalled();
  });

  it("hides a page note, and leaves its hidden state alone when not asked", async () => {
    mockExecProc.mockResolvedValue([{ ...SAMPLE_NOTE_ROW, IsHidden: true }]);
    const res = await updatePageNoteAction({
      pageNoteId: 21,
      body: "Check the archive",
      color: "yellow",
      posX: 10,
      posY: 20,
      isHidden: true,
      rowVer: 4,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.isHidden).toBe(true);
    expect(mockExecProc).toHaveBeenCalledWith(
      "usp_PageNote_Update",
      expect.objectContaining({ IsHidden: true }),
    );
    await updatePageNoteAction({
      pageNoteId: 21,
      body: "Check the archive",
      color: "yellow",
      posX: 10,
      posY: 20,
      rowVer: 4,
    });
    expect(mockExecProc).toHaveBeenLastCalledWith(
      "usp_PageNote_Update",
      expect.objectContaining({ IsHidden: null }),
    );
  });

  it("allows two passages on one page, but not the same place twice", async () => {
    mockExecProc.mockResolvedValue([SAMPLE_LINK_ROW]);
    const end = {
      moduleKey: "decisions" as const,
      projectId: 2,
      entityId: 33,
      subEntityId: null,
      anchorKind: "page" as const,
      anchorKey: null,
      label: "Decision 33",
    };
    const two = await createCrossLinkAction({
      endA: { ...end, passage: { exact: "first", prefix: "", suffix: "" } },
      endB: { ...end, passage: { exact: "second", prefix: "", suffix: "" } },
      linkTitle: "Within",
      noteText: null,
      color: "yellow",
    });
    expect(two.ok).toBe(true);
    const same = await createCrossLinkAction({
      endA: { ...end, passage: { exact: "first", prefix: "", suffix: "" } },
      endB: { ...end, passage: { exact: "first", prefix: "x", suffix: "" } },
      linkTitle: "Same",
      noteText: null,
      color: "yellow",
    });
    expect(same.ok).toBe(false);
  });

  it("maps SQL ADR-0040 NOT_FOUND and RowVer CONFLICT cleanly on update/delete", async () => {
    mockExecProc.mockRejectedValueOnce(new AppError("NOT_FOUND", "Cross-link target not found"));
    const nf = await updateCrossLinkAction({
      crossLinkId: 99,
      linkTitle: "Hidden",
      noteText: null,
      color: "yellow",
      rowVer: 1,
    });
    expect(nf.ok).toBe(false);
    if (!nf.ok) expect(nf.error.code).toBe("NOT_FOUND");

    mockExecProc.mockRejectedValueOnce(new AppError("CONFLICT", "Stale rowver"));
    const cf = await deleteCrossLinkAction({ crossLinkId: 11, rowVer: 1 });
    expect(cf.ok).toBe(false);
    if (!cf.ok) expect(cf.error.code).toBe("CONFLICT");
  });

  it("refuses mutations when licence is read-only", async () => {
    mockRefuseIfReadOnly.mockResolvedValue(true);
    const blocked = await updateCrossLinkAction({
      crossLinkId: 11,
      linkTitle: "Blocked",
      noteText: null,
      color: "yellow",
      rowVer: 1,
    });
    expect(blocked.ok).toBe(false);
    expect(mockExecProc).not.toHaveBeenCalled();
  });

  it("rejects XSS markup at action boundary without touching the database", async () => {
    const res = await createPageNoteAction({
      moduleKey: "dashboard",
      projectId: null,
      entityId: null,
      subEntityId: null,
      anchorKind: "page",
      anchorKey: null,
      anchorLabel: "Dashboard",
      body: "<svg onload=alert(1)>",
      color: "yellow",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VALIDATION");
    expect(mockExecProc).not.toHaveBeenCalled();
  });
});
