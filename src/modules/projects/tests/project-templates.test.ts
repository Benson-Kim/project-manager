import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  updateTag: vi.fn(),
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

import { cloneProjectAction, setProjectTemplateAction } from "../actions";
import { cloneProject, setProjectTemplate } from "../repository/project-templates";
import type { ProjectListRow } from "../schemas/project";
import {
  CLONE_INCLUDE_KEYS,
  cloneIncludeJson,
  cloneIncludeSchema,
  cloneProjectFormSchema,
  cloneProjectInput,
  cloneSources,
  includeField,
} from "../schemas/project-template";

const ALL_FALSE =
  '{"objectives":false,"deliverables":false,"requirements":false,"financials":false,' +
  '"boards":false,"checklists":false,"customColumns":false,"risks":false}';

const cloneInput = {
  sourceProjectId: 4,
  name: "  Office move 2027 ",
  startDate: "2027-01-04",
  include: { deliverables: true, risks: true },
};

beforeEach(() => {
  session = { userId: 7, username: "pm", role: "User" };
  execProc.mockReset();
  revalidatePath.mockReset();
});

describe("the clone include set", () => {
  it("leaves every part out unless it is asked for", () => {
    expect(cloneIncludeSchema.parse({})).toEqual(
      Object.fromEntries(CLONE_INCLUDE_KEYS.map((key) => [key, false])),
    );
  });

  it("refuses a key the proc does not know", () => {
    expect(cloneIncludeSchema.safeParse({ objectives: true, people: true }).success).toBe(false);
    expect(cloneIncludeSchema.safeParse({ files: false }).success).toBe(false);
  });

  it("takes true and false only", () => {
    expect(cloneIncludeSchema.safeParse({ boards: "true" }).success).toBe(false);
    expect(cloneIncludeSchema.safeParse({ boards: 1 }).success).toBe(false);
    expect(cloneIncludeSchema.safeParse({ boards: null }).success).toBe(false);
  });

  it("builds @IncludeJson with every key, in contract order, as booleans", () => {
    expect(cloneIncludeJson({})).toBe(ALL_FALSE);
    expect(JSON.parse(cloneIncludeJson({ customColumns: true, objectives: true }))).toEqual({
      objectives: true,
      deliverables: false,
      requirements: false,
      financials: false,
      boards: false,
      checklists: false,
      customColumns: true,
      risks: false,
    });
    expect(Object.keys(JSON.parse(cloneIncludeJson({ risks: true })))).toEqual([
      ...CLONE_INCLUDE_KEYS,
    ]);
  });

  it("names exactly the keys usp_Project_Clone accepts", () => {
    const proc = readFileSync(
      path.join("db", "procs", "project", "usp_Project_Clone.sql"),
      "utf8",
    ).replace(/--.*$/gm, "");
    const allowList = /NOT IN\s*\(([^)]*)\)/.exec(proc)?.[1] ?? "";
    const keys = [...allowList.matchAll(/N'(\w+)'/g)].map((m) => m[1]);
    expect(keys).toEqual([...CLONE_INCLUDE_KEYS]);
    expect(proc).toMatch(/j\.\[type\]\s*<>\s*3/);
  });

  it("refuses unknown fields on the whole clone request", () => {
    expect(cloneProjectInput.safeParse({ ...cloneInput, ownerUserId: 9 }).success).toBe(false);
    expect(
      cloneProjectInput.safeParse({ ...cloneInput, include: { deliverables: true, audit: true } })
        .success,
    ).toBe(false);
  });

  it("needs a source, a name and a real start date", () => {
    expect(cloneProjectInput.safeParse({ ...cloneInput, sourceProjectId: 0 }).success).toBe(false);
    expect(cloneProjectInput.safeParse({ ...cloneInput, name: "   " }).success).toBe(false);
    expect(cloneProjectInput.safeParse({ ...cloneInput, startDate: "2027-02-30" }).success).toBe(
      false,
    );
  });

  it("reads the form's checkboxes into the include set and nothing else", () => {
    const parsed = cloneProjectFormSchema.parse({
      sourceProjectId: "4",
      name: "Office move",
      startDate: "2027-01-04",
      [includeField("boards")]: "on",
      [includeField("checklists")]: "on",
      "include.people": "on",
    });
    expect(parsed).toEqual({
      sourceProjectId: 4,
      name: "Office move",
      startDate: "2027-01-04",
      include: {
        objectives: false,
        deliverables: false,
        requirements: false,
        financials: false,
        boards: true,
        checklists: true,
        customColumns: false,
        risks: false,
      },
    });
  });

  it("names the missing source on its own field", () => {
    const result = cloneProjectFormSchema.safeParse({
      sourceProjectId: "",
      name: "Office move",
      startDate: "2027-01-04",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join("."))).toEqual(["sourceProjectId"]);
  });
});

describe("the clone and template procs", () => {
  it("usp_Project_Clone gets exactly the contract parameters", async () => {
    execProc.mockResolvedValue([{ NewProjectId: 31 }]);
    const row = await cloneProject(cloneInput, 7);
    expect(row).toEqual({ NewProjectId: 31 });
    expect(execProc).toHaveBeenCalledWith("usp_Project_Clone", {
      ActorUserId: 7,
      SourceProjectId: 4,
      Name: "Office move 2027",
      StartDate: "2027-01-04",
      IncludeJson:
        '{"objectives":false,"deliverables":true,"requirements":false,"financials":false,' +
        '"boards":false,"checklists":false,"customColumns":false,"risks":true}',
    });
  });

  it("usp_Project_SetTemplate gets the flag and the version", async () => {
    execProc.mockResolvedValue([
      { ProjectId: 4, IsTemplate: true, UpdatedAtUtc: new Date(), RowVer: "88" },
    ]);
    const row = await setProjectTemplate({ projectId: 4, isTemplate: true, rowVer: 87 }, 7);
    expect(row.RowVer).toBe(88);
    expect(execProc).toHaveBeenCalledWith("usp_Project_SetTemplate", {
      ActorUserId: 7,
      ProjectId: 4,
      IsTemplate: true,
      RowVer: 87,
    });
  });

  it("the clone action creates under the create permission and refuses without a session", async () => {
    execProc.mockResolvedValue([{ NewProjectId: 31 }]);
    expect(await cloneProjectAction(cloneInput)).toEqual({ ok: true, data: { NewProjectId: 31 } });
    session = null;
    expect(await cloneProjectAction(cloneInput)).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(execProc).toHaveBeenCalledTimes(1);
  });

  it("the clone action refuses an unknown part before reaching the database", async () => {
    const result = await cloneProjectAction({
      ...cloneInput,
      include: { deliverables: true, timeEntries: true },
    } as never);
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(execProc).not.toHaveBeenCalled();
  });

  it("a part the actor cannot read comes back as a refusal", async () => {
    const { AppError } = await import("@/lib/errors");
    execProc.mockRejectedValue(new AppError("FORBIDDEN_ROW", "cannot read"));
    expect(await cloneProjectAction(cloneInput)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN_ROW" },
    });
  });

  it("a stale version on the template switch comes back as a conflict", async () => {
    const { AppError } = await import("@/lib/errors");
    execProc.mockRejectedValue(new AppError("CONFLICT", "changed"));
    expect(
      await setProjectTemplateAction({ projectId: 4, isTemplate: false, rowVer: 3 }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});

describe("the projects a new one can start from", () => {
  const row = (id: number, name: string, isTemplate?: boolean) =>
    ({ ProjectId: id, ProjectName: name, IsTemplate: isTemplate }) as ProjectListRow;

  it("lists templates first, each group keeping the list's name order", () => {
    expect(
      cloneSources([
        row(1, "Alpha"),
        row(2, "Bravo", true),
        row(3, "Charlie", false),
        row(4, "Delta", true),
      ]),
    ).toEqual([
      { id: 2, name: "Bravo", isTemplate: true },
      { id: 4, name: "Delta", isTemplate: true },
      { id: 1, name: "Alpha", isTemplate: false },
      { id: 3, name: "Charlie", isTemplate: false },
    ]);
  });
});
