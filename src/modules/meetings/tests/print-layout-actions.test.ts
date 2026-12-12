import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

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
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import {
  createPrintTemplateAction,
  deletePrintTemplateAction,
  setDefaultPrintTemplateAction,
  setMeetingPrintLayoutAction,
  updatePrintTemplateAction,
} from "../actions/print-layout";
import { listPrintTemplates } from "../repository/print-templates";
import { BUILT_IN_LAYOUT, layoutJson } from "../schemas/print-layout";

type Run = (input: unknown) => Promise<{ ok: boolean; error?: { code: string } }>;

const CASES: {
  name: string;
  run: Run;
  input: Record<string, unknown>;
  proc: string;
  params: Record<string, unknown>;
}[] = [
  {
    name: "setMeetingPrintLayout",
    run: setMeetingPrintLayoutAction,
    input: { meetingId: 2, layout: BUILT_IN_LAYOUT, rowVer: 10 },
    proc: "usp_Meeting_SetPrintLayout",
    params: { ActorUserId: 7, MeetingId: 2, LayoutJson: layoutJson(BUILT_IN_LAYOUT), RowVer: 10 },
  },
  {
    name: "createPrintTemplate",
    run: createPrintTemplateAction,
    input: { name: "  Board pack ", projectId: 24, layout: BUILT_IN_LAYOUT },
    proc: "usp_MinutesPrintTemplate_Create",
    params: {
      ActorUserId: 7,
      Name: "Board pack",
      ProjectId: 24,
      LayoutJson: layoutJson(BUILT_IN_LAYOUT),
    },
  },
  {
    name: "updatePrintTemplate",
    run: updatePrintTemplateAction,
    input: { minutesPrintTemplateId: 4, name: "Board pack", layout: BUILT_IN_LAYOUT, rowVer: 3 },
    proc: "usp_MinutesPrintTemplate_Update",
    params: {
      ActorUserId: 7,
      MinutesPrintTemplateId: 4,
      Name: "Board pack",
      LayoutJson: layoutJson(BUILT_IN_LAYOUT),
      RowVer: 3,
    },
  },
  {
    name: "deletePrintTemplate",
    run: deletePrintTemplateAction,
    input: { minutesPrintTemplateId: 4, rowVer: 3 },
    proc: "usp_MinutesPrintTemplate_Delete",
    params: { ActorUserId: 7, MinutesPrintTemplateId: 4, RowVer: 3 },
  },
  {
    name: "setDefaultPrintTemplate",
    run: setDefaultPrintTemplateAction,
    input: { minutesPrintTemplateId: 4, rowVer: 3 },
    proc: "usp_MinutesPrintTemplate_SetDefault",
    params: { ActorUserId: 7, MinutesPrintTemplateId: 4, RowVer: 3 },
  },
];

describe("print layout actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    execProc.mockResolvedValue([{ MinutesPrintTemplateId: 4, RowVer: 11 }]);
  });

  describe.each(CASES)("$name", ({ run, input, proc, params }) => {
    it("calls its proc once, as the session's user, with every parameter named", async () => {
      const result = await run(input);
      expect(result.ok).toBe(true);
      expect(execProc.mock.calls).toEqual([[proc, params]]);
    });

    it("refuses a key it does not know before any proc runs", async () => {
      const result = await run({ ...input, ownerUserId: 1, isDefault: true });
      expect(result.error?.code).toBe("VALIDATION");
      expect(execProc).not.toHaveBeenCalled();
    });

    it("answers UNAUTHENTICATED without a session, before any proc runs", async () => {
      session = null;
      const result = await run(input);
      expect(result.error?.code).toBe("UNAUTHENTICATED");
      expect(execProc).not.toHaveBeenCalled();
    });

    it("passes on the proc's CONFLICT for a stale version", async () => {
      execProc.mockRejectedValue(new AppError("CONFLICT", "Someone else saved first"));
      expect((await run(input)).error?.code).toBe("CONFLICT");
    });
  });

  it("refuses a layout carrying anything the schema does not know", async () => {
    const layout = { ...BUILT_IN_LAYOUT, footer: { ...BUILT_IN_LAYOUT.footer, html: "<b>x</b>" } };
    const result = await setMeetingPrintLayoutAction({ meetingId: 2, layout, rowVer: 10 });
    expect(result.ok).toBe(false);
    expect(execProc).not.toHaveBeenCalled();
  });

  it("gives a meeting back to the default by storing no layout", async () => {
    await setMeetingPrintLayoutAction({ meetingId: 2, layout: null, rowVer: 10 });
    expect(execProc.mock.calls[0]).toEqual([
      "usp_Meeting_SetPrintLayout",
      { ActorUserId: 7, MeetingId: 2, LayoutJson: null, RowVer: 10 },
    ]);
  });

  it("keeps a template's name to the limit", async () => {
    const result = await createPrintTemplateAction({
      name: "x".repeat(121),
      projectId: null,
      layout: BUILT_IN_LAYOUT,
    });
    expect(result.ok ? null : result.error.code).toBe("VALIDATION");
  });

  it("lists the reader's templates through its proc and parses every row", async () => {
    execProc.mockResolvedValue([
      {
        MinutesPrintTemplateId: 4,
        Name: "Board pack",
        OwnerUserId: 7,
        ProjectId: null,
        LayoutJson: layoutJson(BUILT_IN_LAYOUT),
        IsDefault: true,
        CanEdit: true,
        RowVer: "11",
        ProjectName: null,
      },
    ]);
    const rows = await listPrintTemplates(7, 24);
    expect(execProc.mock.calls[0]).toEqual([
      "usp_MinutesPrintTemplate_List",
      { ActorUserId: 7, ProjectId: 24 },
    ]);
    expect(rows).toEqual([
      {
        MinutesPrintTemplateId: 4,
        Name: "Board pack",
        OwnerUserId: 7,
        ProjectId: null,
        LayoutJson: layoutJson(BUILT_IN_LAYOUT),
        IsDefault: true,
        CanEdit: true,
        RowVer: 11,
      },
    ]);
  });
});
