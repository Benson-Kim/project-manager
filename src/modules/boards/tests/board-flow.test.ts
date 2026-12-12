import "@/lib/rich-text/sanitize";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import type { LookupList } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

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
const execProcSets = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
  execProcSets: (...args: unknown[]) => execProcSets(...args) as Promise<unknown[][]>,
}));

import { readBoardMetricsAction } from "../actions";
import { getBoardMetrics } from "../repository/board-flow";
import { updateBoardColumn } from "../repository/board-columns";
import { updateBoard } from "../repository/boards";
import { updateBoardInput } from "../schemas/board";
import { updateBoardColumnInput } from "../schemas/board-column";
import {
  DELIVERABLE_STATUS_LIST,
  FLOW_RANGE_MAX_DAYS,
  barPercent,
  boardMetricsInput,
  defaultFlowRange,
  flowDays,
  mappedStatusChoices,
  parseBoardMetrics,
  summariseFlow,
} from "../schemas/board-flow";
import { boardFormSchema } from "../schemas/board-form";

const ACTOR = 7;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

beforeEach(() => {
  session = { userId: 7, username: "pm", role: "User" };
  execProc.mockReset();
  execProcSets.mockReset();
});

describe("flow figures as text", () => {
  it("formats a figure in days to one decimal", () => {
    expect(flowDays(2.25)).toBe("2.3");
    expect(flowDays(12)).toBe("12.0");
    expect(flowDays(0)).toBe("0.0");
    expect(flowDays(0.5)).toBe("0.5");
  });

  it("shows a sliver as under a tenth rather than zero", () => {
    expect(flowDays(0.01)).toBe("<0.1");
  });

  it("has no text when the database sent no figure", () => {
    expect(flowDays(null)).toBeNull();
    expect(flowDays(Number.NaN)).toBeNull();
  });

  it("an empty board reads as nothing finished, no open cards and no sprints", () => {
    const summary = summariseFlow(parseBoardMetrics([[], [], [], []]), new Map());
    expect(summary).toEqual({
      lead: { p50: null, p85: null },
      cycle: { p50: null, p85: null },
      anyFinished: false,
      weeks: [],
      totalFinished: 0,
      weekPeak: 0,
      ageing: [],
      agePeak: 0,
      sprints: [],
    });
  });

  it("an empty board whose time set has one row of nulls reads the same", () => {
    const summary = summariseFlow(
      parseBoardMetrics([
        [{ LeadTimeP50: null, LeadTimeP85: null, CycleTimeP50: null, CycleTimeP85: null }],
        [{ WeekStart: day("2026-12-07"), Completed: 0 }],
        [],
        [],
      ]),
      new Map(),
    );
    expect(summary.anyFinished).toBe(false);
    expect(summary.lead).toEqual({ p50: null, p85: null });
    expect(summary.weeks).toEqual([{ WeekStart: "2026-12-07", Completed: 0 }]);
    expect(summary.weekPeak).toBe(0);
  });

  it("cards with no move history still give figures, counted from the day they were made", () => {
    const summary = summariseFlow(
      parseBoardMetrics([
        [{ LeadTimeP50: 4, LeadTimeP85: 9.5, CycleTimeP50: 4, CycleTimeP85: 9.5 }],
        [
          { WeekStart: day("2026-11-30"), Completed: 0 },
          { WeekStart: day("2026-12-07"), Completed: 3 },
        ],
        [{ BoardCardId: 11, Title: null, ColumnName: "Doing", AgeDays: 40.04 }],
        [],
      ]),
      new Map(),
    );
    expect(summary.anyFinished).toBe(true);
    expect(summary.lead).toEqual({ p50: "4.0", p85: "9.5" });
    expect(summary.cycle).toEqual(summary.lead);
    expect(summary.totalFinished).toBe(3);
    expect(summary.weekPeak).toBe(3);
    expect(summary.ageing[0]).toEqual({
      BoardCardId: 11,
      Title: null,
      ColumnName: "Doing",
      AgeDays: 40.04,
    });
    expect(summary.agePeak).toBe(40.04);
  });

  it("the drawer says once how cards with no history are counted", () => {
    const drawer = readFileSync("src/modules/boards/components/flow-drawer.tsx", "utf8");
    expect(drawer.match(/F\.noHistory/g)).toHaveLength(1);
    expect(messages.boardFlow.noHistory).toMatch(/count from the day they were made/);
  });

  it("groups the burndown by sprint, named from the board, with future days left blank", () => {
    const summary = summariseFlow(
      parseBoardMetrics([
        [],
        [],
        [],
        [
          { SprintId: 5, Day: day("2026-12-07"), Remaining: 20, IdealRemaining: 20 },
          { SprintId: 5, Day: day("2026-12-08"), Remaining: 18, IdealRemaining: 10 },
          { SprintId: 5, Day: day("2026-12-09"), Remaining: null, IdealRemaining: 0 },
          { SprintId: 6, Day: "2026-12-14", Remaining: 8, IdealRemaining: 8 },
        ],
      ]),
      new Map([[5, "Sprint one"]]),
    );
    expect(summary.sprints.map((s) => [s.sprintId, s.name, s.days.length, s.peak])).toEqual([
      [5, "Sprint one", 3, 20],
      [6, messages.boardFlow.sprintFallback(6), 1, 8],
    ]);
    expect(summary.sprints[0]!.days[2]).toEqual({
      SprintId: 5,
      Day: "2026-12-09",
      Remaining: null,
      IdealRemaining: 0,
    });
  });

  it("sizes bars against the peak, with a sliver for small values and none for zero", () => {
    expect(barPercent(0, 10)).toBe(0);
    expect(barPercent(null, 10)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(5, 10)).toBe(50);
    expect(barPercent(0.01, 10)).toBe(3);
    expect(barPercent(12, 10)).toBe(100);
  });
});

describe("the flow range", () => {
  it("opens on the 90 days up to today", () => {
    expect(defaultFlowRange("2026-12-11")).toEqual({ from: "2026-09-12", to: "2026-12-11" });
  });

  it("takes real days, start on or before end, at most two years", () => {
    const ok = { boardId: 3, from: "2025-01-01", to: "2026-01-01" };
    expect(boardMetricsInput.safeParse(ok).success).toBe(true);
    expect(boardMetricsInput.safeParse({ ...ok, from: "2026-01-02" }).success).toBe(false);
    expect(boardMetricsInput.safeParse({ ...ok, to: "2026-02-30" }).success).toBe(false);
    expect(
      boardMetricsInput.safeParse({ boardId: 3, from: "2024-01-01", to: "2026-01-01" }).success,
    ).toBe(true);
    expect(FLOW_RANGE_MAX_DAYS).toBe(731);
    expect(
      boardMetricsInput.safeParse({ boardId: 3, from: "2023-12-31", to: "2026-01-01" }).success,
    ).toBe(false);
    expect(boardMetricsInput.safeParse({ ...ok, actorUserId: 1 }).success).toBe(false);
  });

  it("usp_Board_GetMetrics gets exactly its parameters and its four sets are parsed", async () => {
    execProcSets.mockResolvedValue([
      [{ LeadTimeP50: 1.5, LeadTimeP85: 3, CycleTimeP50: 1, CycleTimeP85: 2 }],
      [{ WeekStart: day("2026-12-07"), Completed: 2 }],
      [{ BoardCardId: 4, Title: "Draft", ColumnName: "Doing", AgeDays: 6 }],
      [],
    ]);
    const metrics = await getBoardMetrics(
      { boardId: 3, from: "2026-09-12", to: "2026-12-11" },
      ACTOR,
    );
    expect(execProcSets).toHaveBeenCalledWith("usp_Board_GetMetrics", {
      ActorUserId: ACTOR,
      BoardId: 3,
      From: "2026-09-12",
      To: "2026-12-11",
    });
    expect(metrics.times.LeadTimeP50).toBe(1.5);
    expect(metrics.weeks).toEqual([{ WeekStart: "2026-12-07", Completed: 2 }]);
  });

  it("the read action needs a session and still works while changes are paused", async () => {
    const source = readFileSync("src/modules/boards/actions/index.ts", "utf8").replace(
      /\r\n/g,
      "\n",
    );
    const block = source.slice(source.indexOf("export const readBoardMetricsAction"));
    expect(block).toMatch(/permission: "boards:read",\n\s+licence: "read",/);
    session = null;
    expect(
      await readBoardMetricsAction({ boardId: 3, from: "2026-09-12", to: "2026-12-11" }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect(execProcSets).not.toHaveBeenCalled();
  });
});

describe("deliverable status sync on a board", () => {
  const list = (...labels: string[]): LookupList => ({
    key: DELIVERABLE_STATUS_LIST,
    rowVer: 1,
    tintRows: false,
    options: labels.map((label, index) => ({ id: index + 1, label, locked: false, color: null })),
  });

  it("offers only the live deliverable statuses, in the list's order", () => {
    expect(mappedStatusChoices(list("Not started", "In progress", "Done"), null)).toEqual([
      "Not started",
      "In progress",
      "Done",
    ]);
    expect(mappedStatusChoices(undefined, null)).toEqual([]);
  });

  it("keeps a column's mapping the list no longer has, so a save does not clear it unseen", () => {
    expect(mappedStatusChoices(list("Open", "Done"), "Closed")).toEqual(["Open", "Done", "Closed"]);
    expect(mappedStatusChoices(list("Open", "Done"), "Done")).toEqual(["Open", "Done"]);
  });

  it("reads its statuses from the one list the deliverable screens use", () => {
    expect(DELIVERABLE_STATUS_LIST).toBe("key-deliverable.status");
    const dialog = readFileSync("src/modules/boards/components/column-dialog.tsx", "utf8");
    expect(dialog).toContain("useLookupLists().lists[DELIVERABLE_STATUS_LIST]");
    expect(dialog).toContain("mappedStatusChoices(statusList, column.MappedDeliverableStatus)");
    const page = readFileSync("src/modules/boards/components/board-page.tsx", "utf8");
    expect(page).toContain("DELIVERABLE_STATUS_LIST], session)");
  });

  it("sends a column's mapping, or its clearing, only when the form carries it", async () => {
    execProc.mockResolvedValue([
      {
        BoardColumnId: 10,
        BoardId: 3,
        Name: "Done",
        Category: "done",
        WipLimit: null,
        SortOrder: 3,
        RowVer: "8",
      },
    ]);
    const base = { boardColumnId: 10, rowVer: 7, name: "Done", category: "done", wipLimit: null };
    await updateBoardColumn({ ...base, mappedDeliverableStatus: " Done " } as never, ACTOR);
    await updateBoardColumn({ ...base, mappedDeliverableStatus: null } as never, ACTOR);
    await updateBoardColumn(base as never, ACTOR);
    const params = execProc.mock.calls.map((call) => call[1] as Record<string, unknown>);
    expect(params[0]).toMatchObject({ MappedDeliverableStatus: "Done", MappedStatusSet: true });
    expect(params[1]).toMatchObject({ MappedDeliverableStatus: null, MappedStatusSet: true });
    expect(params[2]).not.toHaveProperty("MappedDeliverableStatus");
    expect(params[2]).not.toHaveProperty("MappedStatusSet");
  });

  it("refuses a blank or overlong status label before the proc", () => {
    const base = { boardColumnId: 10, rowVer: 7, name: "Done", category: "done", wipLimit: null };
    expect(
      updateBoardColumnInput.safeParse({ ...base, mappedDeliverableStatus: "  " }).success,
    ).toBe(false);
    expect(
      updateBoardColumnInput.safeParse({ ...base, mappedDeliverableStatus: "x".repeat(51) })
        .success,
    ).toBe(false);
  });

  it("the column form sends none as a clearing", () => {
    const schema = boardFormSchema(updateBoardColumnInput, { boardColumnId: 10, rowVer: 7 });
    expect(
      schema.parse({ name: "Done", category: "done", wipLimit: "", mappedDeliverableStatus: "" }),
    ).toMatchObject({ mappedDeliverableStatus: null });
  });

  it("the board switch is opt-in and left alone when the form does not carry it", async () => {
    execProc.mockResolvedValue([
      {
        BoardId: 3,
        ProjectId: 2,
        Name: "Delivery",
        Description: null,
        CreatedBy: 7,
        CreatedAtUtc: new Date(),
        UpdatedAtUtc: null,
        RowVer: "9",
      },
    ]);
    const schema = boardFormSchema(updateBoardInput, {
      boardId: 3,
      rowVer: 8,
      syncDeliverableStatus: true,
    });
    expect(schema.parse({ name: "Delivery", description: "" }).syncDeliverableStatus).toBe(false);
    expect(
      schema.parse({ name: "Delivery", description: "", syncDeliverableStatus: "on" })
        .syncDeliverableStatus,
    ).toBe(true);
    await updateBoard(
      { boardId: 3, rowVer: 8, name: "Delivery", syncDeliverableStatus: true },
      ACTOR,
    );
    await updateBoard({ boardId: 3, rowVer: 8, name: "Delivery" }, ACTOR);
    const params = execProc.mock.calls.map((call) => call[1] as Record<string, unknown>);
    expect(params[0]).toMatchObject({ SyncDeliverableStatus: true });
    expect(params[1]).not.toHaveProperty("SyncDeliverableStatus");
  });
});
