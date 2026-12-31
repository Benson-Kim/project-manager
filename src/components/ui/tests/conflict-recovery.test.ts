import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/action";
import { messages } from "@/lib/messages";
import {
  conflictChoices,
  copyFileName,
  saveTwoStepCopy,
  trySaveAsNew,
  unsavedText,
  withoutIdentity,
} from "../conflict-recovery";

describe("the choices after someone else saved first", () => {
  it("offers a new copy only where the record can be created", () => {
    const saveAsNew = () => Promise.resolve({ ok: true as const });
    expect(conflictChoices({ saveAsNew })).toEqual(["download", "saveAsNew", "discard"]);
    expect(conflictChoices({})).toEqual(["download", "discard"]);
  });

  it("is the one list the dialog shows", () => {
    const dialog = readFileSync("src/components/ui/conflict-dialog.tsx", "utf8");
    expect(dialog).toContain("conflictChoices(recovery).map(");
    expect(dialog).toContain('autoFocus={choice === "download"}');
  });
});

describe("saving a new copy", () => {
  const general = { ok: false, message: messages.errors.INTERNAL };

  it("answers with the general message when the save fails outright", async () => {
    await expect(
      trySaveAsNew(() => Promise.reject(new TypeError("Failed to fetch"))),
    ).resolves.toEqual(general);
    await expect(
      trySaveAsNew(() => {
        throw new Error("thrown before a promise");
      }),
    ).resolves.toEqual(general);
  });

  it("passes the save's own answer through unchanged", async () => {
    const refused = { ok: false as const, message: "That name is already used." };
    await expect(trySaveAsNew(() => Promise.resolve(refused))).resolves.toBe(refused);
    await expect(trySaveAsNew(() => Promise.resolve({ ok: true as const }))).resolves.toEqual({
      ok: true,
    });
  });

  it("is how the dialog saves", () => {
    const dialog = readFileSync("src/components/ui/conflict-dialog.tsx", "utf8");
    expect(dialog).toContain("trySaveAsNew(recovery.saveAsNew, setProgress)");
    expect(dialog).not.toMatch(/recovery\s*\.saveAsNew\(\)/);
  });
});

describe("a copy created empty and then filled", () => {
  type Copy = { id: number; rowVer: number };
  const made = (id: number): ActionResult<Copy> => ({ ok: true, data: { id, rowVer: 1 } });
  const refused = (code: "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "DUPLICATE", message: string) =>
    ({ ok: false, error: { code, message } }) as const;

  it("creates once, fills it and lets it go", async () => {
    const unfilled = { current: null as Copy | null };
    const create = vi.fn(() => Promise.resolve(made(7)));
    const fill = vi.fn(() => Promise.resolve({ ok: true as const, data: null }));
    await expect(saveTwoStepCopy(unfilled, { create, fill })).resolves.toEqual({
      ok: true,
      created: { id: 7, rowVer: 1 },
    });
    expect(fill).toHaveBeenCalledWith({ id: 7, rowVer: 1 });
    expect(unfilled.current).toBeNull();
  });

  it("fills the copy it already made on the next try, never taking the name twice", async () => {
    const unfilled = { current: null as Copy | null };
    const create = vi.fn(() => Promise.resolve(made(7)));
    const fill = vi
      .fn<(copy: Copy) => Promise<ActionResult<unknown>>>()
      .mockResolvedValueOnce(refused("VALIDATION", "The diagram is too large to save"))
      .mockResolvedValueOnce({ ok: true, data: null });
    await expect(saveTwoStepCopy(unfilled, { create, fill })).resolves.toEqual({
      ok: false,
      message: "The diagram is too large to save",
    });
    expect(unfilled.current).toEqual({ id: 7, rowVer: 1 });
    await expect(saveTwoStepCopy(unfilled, { create, fill })).resolves.toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(fill).toHaveBeenNthCalledWith(2, { id: 7, rowVer: 1 });
  });

  it("starts over when the copy it made is gone or was changed meanwhile", async () => {
    for (const code of ["NOT_FOUND", "CONFLICT"] as const) {
      const unfilled = { current: { id: 7, rowVer: 1 } as Copy | null };
      const create = vi.fn(() => Promise.resolve(made(8)));
      const fill = vi.fn(() => Promise.resolve(refused(code, "gone")));
      await saveTwoStepCopy(unfilled, { create, fill });
      expect(create).not.toHaveBeenCalled();
      expect(unfilled.current).toBeNull();
    }
  });

  it("shows why the copy could not be made, and keeps nothing", async () => {
    const unfilled = { current: null as Copy | null };
    const fill = vi.fn();
    const create = () =>
      Promise.resolve(refused("DUPLICATE", "A diagram with this name already exists"));
    await expect(saveTwoStepCopy(unfilled, { create, fill })).resolves.toEqual({
      ok: false,
      message: "A diagram with this name already exists",
    });
    expect(fill).not.toHaveBeenCalled();
    expect(unfilled.current).toBeNull();
  });

  it("is how the diagram and the whiteboard save a copy", () => {
    for (const file of [
      "src/modules/bpmn/components/bpmn-workspace.tsx",
      "src/modules/whiteboard/components/whiteboard-workspace.tsx",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("saveTwoStepCopy(unfilledCopy, {");
      expect(source).not.toMatch(/const created = await create/);
    }
  });
});

describe("the unsaved copy", () => {
  const typed = [
    { label: "Title", value: "Supplier late <again> & over budget" },
    { label: "Notes", value: "Line one\nLine two\n\n  indented, with trailing space " },
    { label: "Owner", value: "" },
    { label: "Ref", value: "R-12 \"draft\" 'v2' é ✓" },
  ];

  it("holds exactly what was typed, field by field, under each field's label", () => {
    const text = unsavedText(typed);
    expect(text).toBe(
      "Title\nSupplier late <again> & over budget\n\n" +
        "Notes\nLine one\nLine two\n\n  indented, with trailing space \n\n" +
        "Owner\n\n\n" +
        "Ref\nR-12 \"draft\" 'v2' é ✓\n",
    );
    for (const { value } of typed) expect(text).toContain(value);
  });

  it("is named after the record, as a file Windows accepts", () => {
    expect(copyFileName('Risk: "late" <supplier>?', "txt")).toBe("Risk late supplier.txt");
    expect(copyFileName("   ", "json")).toBe("unsaved.json");
    expect(copyFileName("CON", "bpmn")).toBe("_CON.bpmn");
  });

  it("goes in as a new record without the old record's id and version", () => {
    const data = new FormData();
    data.append("riskIssueId", "4");
    data.append("rowVer", "99");
    data.append("title", "Supplier late");
    data.append("tags", "a");
    data.append("tags", "b");
    const copy = withoutIdentity(data, ["riskIssueId", "rowVer"]);
    expect([...copy.entries()]).toEqual([
      ["title", "Supplier late"],
      ["tags", "a"],
      ["tags", "b"],
    ]);
  });
});

describe("the editors that hand over a copy", () => {
  it.each([
    ["src/modules/whiteboard/components/whiteboard-workspace.tsx", "can.create"],
    ["src/modules/bpmn/components/bpmn-workspace.tsx", "can.create"],
  ])("%s offers a new copy only with the create permission", (file, gate) => {
    const text = readFileSync(file, "utf8");
    expect(text).toContain(`saveAsNew: ${gate}`);
    expect(text).toContain("<ConflictRecoveryButton");
  });

  it("gives a sheet form a new copy only through its own create action", () => {
    const hook = readFileSync("src/components/ui/form/use-sheet-form-actions.ts", "utf8");
    expect(hook).toContain("create: copy && copy.canCreate !== false ? createAction : undefined");
  });
});

describe("a long save as a new copy", () => {
  it("can say what it is waiting for", async () => {
    const report = vi.fn();
    await trySaveAsNew(async (say) => {
      say("Waiting");
      return { ok: true };
    }, report);
    expect(report).toHaveBeenCalledWith("Waiting");
  });
});
