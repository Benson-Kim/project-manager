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
const execProcSets = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
  execProcSets: (...args: unknown[]) => execProcSets(...args) as Promise<unknown[][]>,
}));

import { AppError } from "@/lib/errors";
import {
  createPageTemplateAction,
  deletePageTemplateAction,
  setStarterHiddenAction,
  updatePageTemplateAction,
} from "../actions/page-templates";
import { listPageTemplates } from "../repository/page-templates";

type Run = (input: unknown) => Promise<{ ok: boolean; error?: { code: string } }>;

const fields = {
  name: "  Weekly sync ",
  description: "  Agenda and actions ",
  title: "Sync {{today}}",
  fontFamily: "font-serif",
  fontSize: "17px",
  html: "<h2>Agenda</h2><p>{{projectName}}</p>",
};
const stored = {
  Name: "Weekly sync",
  Description: "Agenda and actions",
  Title: "Sync {{today}}",
  FontFamily: "font-serif",
  FontSize: "17px",
  Html: "<h2>Agenda</h2><p>{{projectName}}</p>",
};

const CASES: {
  name: string;
  run: Run;
  input: Record<string, unknown>;
  proc: string;
  params: Record<string, unknown>;
}[] = [
  {
    name: "createPageTemplate",
    run: createPageTemplateAction,
    input: { ...fields, projectId: 24 },
    proc: "usp_NotePageTemplate_Create",
    params: { ActorUserId: 7, ...stored, ProjectId: 24 },
  },
  {
    name: "updatePageTemplate",
    run: updatePageTemplateAction,
    input: { ...fields, notePageTemplateId: 4, rowVer: 3 },
    proc: "usp_NotePageTemplate_Update",
    params: { ActorUserId: 7, NotePageTemplateId: 4, ...stored, RowVer: 3 },
  },
  {
    name: "deletePageTemplate",
    run: deletePageTemplateAction,
    input: { notePageTemplateId: 4, rowVer: 3 },
    proc: "usp_NotePageTemplate_Delete",
    params: { ActorUserId: 7, NotePageTemplateId: 4, RowVer: 3 },
  },
  {
    name: "setStarterHidden",
    run: setStarterHiddenAction,
    input: { starterKey: "decision-record", hidden: true },
    proc: "usp_NotePageTemplate_SetStarterHidden",
    params: { ActorUserId: 7, StarterKey: "decision-record", Hidden: true },
  },
];

describe("page template actions", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
    execProcSets.mockReset();
    execProc.mockImplementation((proc: string) =>
      Promise.resolve(
        proc.endsWith("_SetStarterHidden")
          ? [{ StarterKey: "decision-record" }]
          : [{ NotePageTemplateId: 4, RowVer: 11 }],
      ),
    );
  });

  describe.each(CASES)("$name", ({ run, input, proc, params }) => {
    it("calls its proc once, as the session's user, with every parameter named", async () => {
      const result = await run(input);
      expect(result.ok).toBe(true);
      expect(execProc.mock.calls).toEqual([[proc, params]]);
    });

    it("refuses a key it does not know before any proc runs", async () => {
      const result = await run({ ...input, ownerUserId: 1 });
      expect(result.error?.code).toBe("VALIDATION");
      expect(execProc).not.toHaveBeenCalled();
    });

    it("answers UNAUTHENTICATED without a session, before any proc runs", async () => {
      session = null;
      const result = await run(input);
      expect(result.error?.code).toBe("UNAUTHENTICATED");
      expect(execProc).not.toHaveBeenCalled();
    });

    it("passes on the proc's refusal of someone without the right", async () => {
      execProc.mockRejectedValue(new AppError("FORBIDDEN_ROW", "Not allowed"));
      expect((await run(input)).error?.code).toBe("FORBIDDEN_ROW");
    });

    it("passes on the proc's CONFLICT for a stale version", async () => {
      execProc.mockRejectedValue(new AppError("CONFLICT", "Someone else saved first"));
      expect((await run(input)).error?.code).toBe("CONFLICT");
    });
  });

  it.each([
    ["a blank name", { name: "   " }],
    ["a name over 120 characters", { name: "n".repeat(121) }],
    ["a description over 300 characters", { description: "d".repeat(301) }],
    ["a page title over 200 characters", { title: "t".repeat(201) }],
    ["a typeface the page does not offer", { fontFamily: "font-comic" }],
    ["a text size the page does not offer", { fontSize: "99px" }],
    ["a body over the limit", { html: `<p>${"x".repeat(100_001)}</p>` }],
  ])("refuses %s before any proc runs", async (_label, patch) => {
    const result = await createPageTemplateAction({ ...fields, projectId: null, ...patch });
    expect(result.ok ? null : result.error?.code).toBe("VALIDATION");
    expect(execProc).not.toHaveBeenCalled();
  });

  it("refuses a starter the app does not have", async () => {
    const result = await setStarterHiddenAction({ starterKey: "tpl-arch", hidden: true });
    expect(result.ok ? null : result.error.code).toBe("VALIDATION");
    expect(execProc).not.toHaveBeenCalled();
  });

  it("stores the body sanitised: no script, no handler, no picture", async () => {
    await createPageTemplateAction({
      ...fields,
      projectId: null,
      html:
        '<p onclick="steal()">Hi <img src="x" onerror="alert(1)"></p>' +
        "<script>alert(1)</script><h2>{{author}}</h2>",
    });
    const html = String(execProc.mock.calls[0]![1].Html);
    expect(html).not.toMatch(/<script|onerror|onclick|<img|alert/i);
    expect(html).toContain("<h2>{{author}}</h2>");
  });

  it("sanitises again right before the proc, whatever reached the repository", async () => {
    const { createPageTemplate } = await import("../repository/page-templates");
    await createPageTemplate(
      {
        name: "Raw",
        description: null,
        title: null,
        fontFamily: "font-sans",
        fontSize: "15px",
        html: '<p>ok</p><script>alert(1)</script><img src="/a.png">',
        projectId: null,
      },
      7,
    );
    expect(execProc.mock.calls[0]![1].Html).toBe("<p>ok</p>");
  });

  it("keeps a blank description and title as none", async () => {
    await createPageTemplateAction({ ...fields, description: "  ", title: "", projectId: null });
    expect(execProc.mock.calls[0]![1]).toMatchObject({ Description: null, Title: null });
  });

  it("lists the templates and the hidden starters through one proc and parses every row", async () => {
    execProcSets.mockResolvedValue([
      [
        {
          NotePageTemplateId: 4,
          Name: "Weekly sync",
          Description: null,
          Title: "Sync {{today}}",
          FontFamily: "font-serif",
          FontSize: "17px",
          Html: "<p>x</p>",
          OwnerUserId: 7,
          ProjectId: 24,
          ProjectName: "Bridge",
          CanEdit: false,
          UpdatedAtUtc: new Date("2026-12-01T00:00:00Z"),
          RowVer: "11",
        },
      ],
      [{ StarterKey: "retrospective" }],
    ]);
    const data = await listPageTemplates(7, 24);
    expect(execProcSets).toHaveBeenCalledWith("usp_NotePageTemplate_List", {
      ActorUserId: 7,
      ProjectId: 24,
    });
    expect(data.templates[0]).toMatchObject({ NotePageTemplateId: 4, RowVer: 11, CanEdit: false });
    expect(data.hiddenStarters).toEqual(["retrospective"]);
  });
});
