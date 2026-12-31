import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

let session: Session = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: () => Promise.resolve(session),
  },
}));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { saveFieldNamesAction } from "../actions/field-labels";
import { listFieldLabels } from "../repository/field-labels";
import { PROJECT_FIELDS, saveFieldNamesInput, shownFieldNames } from "../schemas/field-label";
import { projectFormSchema } from "../schemas/project-form";

const M = messages.projects.fieldNames;

const fields = (names: Partial<Record<string, string | null>> = {}) =>
  PROJECT_FIELDS.map(({ key }) => ({
    fieldKey: key,
    label: names[key] ?? null,
    rowVer: null as number | null,
  }));

const messagesOf = (input: unknown) =>
  saveFieldNamesInput.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];

beforeEach(() => {
  execProc.mockReset();
  session = { userId: 7, username: "pm", role: "User" };
});

describe("the names a project's four fields show", () => {
  it("are the original ones until a field is named", () => {
    expect(shownFieldNames([])).toEqual({ DO: "DO", DA: "DA", DAS: "DAS", A1: "A1" });
    expect(shownFieldNames([{ FieldKey: "DA", Label: "Design", RowVer: 4 }]).DA).toBe("Design");
  });
});

describe("saving the names", () => {
  it("takes the four together, trimmed, with a swap among them", () => {
    const parsed = saveFieldNamesInput.parse({
      fields: fields({ DO: "  A1  ", A1: "DO" }),
    });
    expect(parsed.fields.map((field) => field.label)).toEqual(["A1", null, null, "DO"]);
  });

  it("refuses a blank name and one over 80 characters", () => {
    expect(messagesOf({ fields: fields({ DO: "   " }) })).toEqual([M.required]);
    expect(messagesOf({ fields: fields({ DO: "x".repeat(81) }) })).toEqual([
      messages.customColumns.tooLong(80),
    ]);
    expect(messagesOf({ fields: fields({ DO: "x".repeat(80) }) })).toEqual([]);
  });

  it("refuses names alike ignoring case, another field's original name included", () => {
    expect(messagesOf({ fields: fields({ DO: "One", DA: "one" }) })).toEqual([
      M.duplicate,
      M.duplicate,
    ]);
    expect(messagesOf({ fields: fields({ DO: "das" }) })).toEqual([M.duplicate, M.duplicate]);
  });

  it("refuses an unknown field, a field twice, a field left out and an unknown property", () => {
    const [first, ...rest] = fields();
    for (const input of [
      { fields: [{ ...first, fieldKey: "ProjectName" }, ...rest] },
      { fields: [{ ...first, fieldKey: "DA" }, ...rest] },
      { fields: rest },
      { fields: fields(), extra: true },
    ]) {
      expect(saveFieldNamesInput.safeParse(input).success).toBe(false);
    }
  });

  it("calls the one proc with the four names, their versions and the original names", async () => {
    execProc.mockResolvedValue([{ FieldKey: "DO", Label: "Design", RowVer: "12" }]);
    const input = fields({ DO: "Design" });
    input[1]!.rowVer = 9;

    const result = await saveFieldNamesAction({ fields: input });

    expect(result).toEqual({ ok: true, data: [{ FieldKey: "DO", Label: "Design", RowVer: 12 }] });
    expect(execProc).toHaveBeenCalledTimes(1);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectFieldLabel_Save", {
      LabelsJson: JSON.stringify(input),
      BuiltInJson: JSON.stringify(PROJECT_FIELDS.map(({ key, name }) => ({ key, name }))),
      ActorUserId: 7,
    });
  });

  it("answers a stale version as a conflict and a refused person as forbidden", async () => {
    for (const code of ["CONFLICT", "FORBIDDEN_ROW"] as const) {
      execProc.mockRejectedValueOnce(new AppError(code, code));
      const result = await saveFieldNamesAction({ fields: fields() });
      expect(result).toMatchObject({ ok: false, error: { code } });
    }
  });

  it("reaches no proc with a refused input", async () => {
    const result = await saveFieldNamesAction({ fields: fields({ DO: " " }) });
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(execProc).not.toHaveBeenCalled();
  });

  it("reads the names as the signed-in user", async () => {
    execProc.mockResolvedValue([]);
    expect(await listFieldLabels(7)).toEqual([]);
    expect(execProc).toHaveBeenCalledWith("usp_ProjectFieldLabel_List", { ActorUserId: 7 });
  });
});

describe("one set of four fields", () => {
  const keys = PROJECT_FIELDS.map((field) => field.key);

  it("is what the table allows", () => {
    const migration = readFileSync(
      join("db", "migrations", "165_project_field_labels.sql"),
      "utf8",
    );
    const listed = /FieldKey IN \(([^)]*)\)/.exec(migration)?.[1] ?? "";
    expect([...listed.matchAll(/'(\w+)'/g)].map((match) => match[1])).toEqual(keys);
  });

  it("is what the project form sends", () => {
    for (const { key, formName } of PROJECT_FIELDS) {
      const parsed = projectFormSchema.parse({ projectName: "p", [formName]: "on" });
      expect(parsed[formName]).toBe(true);
      expect(key.toLowerCase()).toBe(formName);
    }
  });
});
