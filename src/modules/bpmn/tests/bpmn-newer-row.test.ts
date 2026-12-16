import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { takesNewerRow } from "../components/use-diagram-save";

describe("a refreshed diagram row", () => {
  it("is shown when it is newer and everything here is saved", () => {
    expect(takesNewerRow("saved", 4, 5)).toBe(true);
  });

  it("never replaces work that is not saved", () => {
    for (const status of ["unsaved", "saving", "failed", "conflict", "tooLarge"] as const)
      expect(takesNewerRow(status, 4, 5)).toBe(false);
  });

  it("is ignored when this editor already holds that version or a later one", () => {
    expect(takesNewerRow("saved", 5, 5)).toBe(false);
    expect(takesNewerRow("saved", 6, 5)).toBe(false);
  });

  it("does not remount the workspace", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/bpmn/components/bpmn-workspace.tsx"),
      "utf8",
    );
    expect(source).toContain("<Workspace key={props.row.BpmnDiagramId} {...props} />");
  });
});
