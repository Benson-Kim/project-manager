import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  formToSave,
  isSaveShortcut,
  isWorkForm,
  registerSaveWork,
  registeredSaveWork,
  saveTarget,
} from "../save-work";

const key = (
  k: string,
  mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {},
) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  ...mods,
});

describe("isSaveShortcut", () => {
  it("takes Ctrl+S and Cmd+S, not other keys or chords", () => {
    expect(isSaveShortcut(key("s", { ctrlKey: true }))).toBe(true);
    expect(isSaveShortcut(key("S", { metaKey: true }))).toBe(true);
    expect(isSaveShortcut(key("s"))).toBe(false);
    expect(isSaveShortcut(key("s", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSaveShortcut({ ...key("s", { ctrlKey: true }), defaultPrevented: true })).toBe(false);
  });
});

describe("formToSave", () => {
  it("saves the form the user is in first", () => {
    expect(formToSave({ around: "notes", dialogs: [["dialog"]], page: ["a", "b"] })).toBe("notes");
  });

  it("saves the top dialog's form, and never the page behind a dialog", () => {
    expect(formToSave({ around: null, dialogs: [["first"], ["top"]], page: ["page"] })).toBe("top");
    expect(formToSave({ around: null, dialogs: [[]], page: ["page"] })).toBeNull();
  });

  it("saves the page's only form, and none when it is not clear which", () => {
    expect(formToSave({ around: null, dialogs: [], page: ["only"] })).toBe("only");
    expect(formToSave({ around: null, dialogs: [], page: ["a", "b"] })).toBeNull();
  });
});

describe("isWorkForm", () => {
  const formIn = (ancestors: string[], self = "form") =>
    ({
      closest: (sel: string) =>
        sel.split(",").some((s) => ancestors.includes(s.trim())) ? self : null,
      matches: (sel: string) => sel === self,
    }) as unknown as Element;

  it("never takes Sign out in the sidebar or the account menu, so a save on the dashboard cannot sign out", () => {
    expect(isWorkForm(formIn(["nav"]))).toBe(false);
    expect(isWorkForm(formIn(['[role="menu"]']))).toBe(false);
  });

  it("takes forms in the main area and in open dialogs, but not a search", () => {
    expect(isWorkForm(formIn(["main"]))).toBe(true);
    expect(isWorkForm(formIn(['[role="dialog"]']))).toBe(true);
    expect(isWorkForm(formIn(["main"], '[role="search"]'))).toBe(false);
  });
});

describe("registerSaveWork", () => {
  it("gives the shortcut to the latest registration and back when it leaves", () => {
    const notebook = vi.fn();
    const drawing = vi.fn();
    const stopNotebook = registerSaveWork(notebook);
    expect(registeredSaveWork()).toBe(notebook);

    const stopDrawing = registerSaveWork(drawing);
    expect(registeredSaveWork()).toBe(drawing);

    stopDrawing();
    stopDrawing();
    expect(registeredSaveWork()).toBe(notebook);
    stopNotebook();
    expect(registeredSaveWork()).toBeNull();
  });
});

describe("saveTarget", () => {
  const work = () => undefined;

  it("saves registered work before the page's forms, so a notebook page never hears there is nothing to save", () => {
    expect(saveTarget({ around: null, dialogs: [], page: ["only"] }, work)).toEqual({ work });
    expect(saveTarget({ around: null, dialogs: [], page: [] }, work)).toEqual({ work });
  });

  it("still saves the form the user is typing in, and a dialog's form, first", () => {
    expect(saveTarget({ around: "template", dialogs: [], page: [] }, work)).toEqual({
      form: "template",
    });
    expect(saveTarget({ around: null, dialogs: [["dialog"]], page: [] }, work)).toEqual({
      form: "dialog",
    });
    expect(saveTarget({ around: null, dialogs: [[]], page: [] }, work)).toBeNull();
  });

  it("has nothing to save without registered work or a clear form", () => {
    expect(saveTarget({ around: null, dialogs: [], page: [] }, null)).toBeNull();
    expect(saveTarget({ around: null, dialogs: [], page: ["a", "b"] }, null)).toBeNull();
  });
});

describe("one owner for Ctrl+S", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  it("the notebook saves through the registry and keeps no Ctrl+S listener of its own", () => {
    const workspace = read("src/modules/notes/components/notebook/workspace.tsx");
    expect(workspace).toMatch(/registerSaveWork\(/);
    expect(workspace).not.toMatch(/toLowerCase\(\) === "s"/);
  });

  it("the drawing editors save now through the registry", () => {
    for (const path of [
      "src/modules/whiteboard/components/use-whiteboard-save.ts",
      "src/modules/bpmn/components/use-diagram-save.ts",
    ])
      expect(read(path), path).toMatch(/return useDrawingSave\(/);
    expect(read("src/components/shell/use-drawing-save.ts")).toMatch(
      /registerSaveWork\(\(\) => void save\(latest\.current\)\)/,
    );
  });

  it("the app-wide shortcut asks the registry before it says there is nothing to save", () => {
    const shortcut = read("src/components/shell/save-work-shortcut.tsx");
    expect(shortcut).toMatch(/saveTarget\(candidates\(from\), registeredSaveWork\(\)\)/);
  });
});
