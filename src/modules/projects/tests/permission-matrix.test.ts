import { describe, expect, it } from "vitest";
import { OVERRIDABLE_MODULES } from "@/lib/auth/rbac";
import {
  PERMISSION_GROUPS,
  SECTION_LABELS,
  cellState,
  changedSections,
  draftFromTemplate,
  draftOverrides,
  groupsInView,
  hasChanges,
  highestLevel,
  withCell,
  withColumn,
  withSections,
  type Choices,
  type Draft,
} from "../components/permission-matrix";

const draft = (level: Draft["level"], choices: Choices = {}): Draft => ({ level, choices });
const shown = (groups: ReturnType<typeof groupsInView>) => groups.flatMap((g) => [...g.modules]);

describe("the sections of the permissions window", () => {
  it("lists every section once, in the project menu's six groups and order", () => {
    const listed = PERMISSION_GROUPS.flatMap((group) => [...group.modules]);
    expect([...listed].sort()).toEqual([...OVERRIDABLE_MODULES].sort());
    expect(PERMISSION_GROUPS.map((group) => [group.key, group.modules])).toEqual([
      ["strategy", ["objectives", "financials", "financial-tax-invoices"]],
      ["requirements", ["key-deliverables", "requirements"]],
      ["execution", ["boards", "checklists", "daily-activities", "todo-items", "todo-alerts"]],
      [
        "governance",
        [
          "decisions",
          "risks-issues",
          "assumptions-constraints",
          "parking-lot",
          "questions-answers",
          "governance",
        ],
      ],
      ["workspace", ["whiteboard", "bpmn", "meetings", "notes", "page-notes", "cross-links"]],
      ["communication", ["stakeholders", "suppliers", "keywords"]],
    ]);
  });

  it("finds a section by its name or its group's, ignoring case and spaces around", () => {
    expect(shown(groupsInView("  PARKING ", null))).toEqual(["parking-lot"]);
    expect(shown(groupsInView("execution", null))).toEqual(PERMISSION_GROUPS[2]!.modules);
    expect(groupsInView("nothing here", null)).toEqual([]);
    expect(shown(groupsInView("", null))).toHaveLength(OVERRIDABLE_MODULES.length);
  });

  it("with Overrides only, shows what the filter lets through and the words match", () => {
    const only = new Set(["notes", "parking-lot"] as const);
    expect(shown(groupsInView("", only))).toEqual(["parking-lot", "notes"]);
    expect(shown(groupsInView(SECTION_LABELS.notes, only))).toEqual(["notes"]);
    expect(groupsInView("", new Set())).toEqual([]);
  });
});

describe("a cell", () => {
  it("follows the level until it is changed", () => {
    const d = draft("Contributor");
    expect(cellState(d, "boards", "create")).toEqual({
      allowed: true,
      byDefault: true,
      override: null,
      locked: false,
    });
    expect(cellState(d, "boards", "delete").allowed).toBe(false);
    expect(cellState(withCell(d, "boards", "delete", "allow"), "boards", "delete")).toMatchObject({
      allowed: true,
      byDefault: false,
      override: "allow",
    });
  });

  it("goes back to the default when it is set to what the level gives", () => {
    const denied = withCell(draft("Contributor"), "boards", "create", "deny");
    expect(draftOverrides(denied)).toHaveLength(1);
    expect(withCell(denied, "boards", "create", "allow").choices["boards:create"]).toBe("");
    expect(withCell(denied, "boards", "create", "default").choices["boards:create"]).toBe("");
  });

  it("is locked while View is denied, and comes back with the choice it had", () => {
    const granted = withCell(draft("Viewer"), "notes", "create", "allow");
    const hidden = withCell(granted, "notes", "read", "deny");
    expect(cellState(hidden, "notes", "create")).toMatchObject({
      allowed: false,
      override: null,
      locked: true,
    });
    expect(cellState(hidden, "notes", "read")).toMatchObject({ override: "deny", locked: false });
    expect(draftOverrides(hidden)).toEqual([{ module: "notes", verb: "read", allowed: false }]);
    const back = withCell(hidden, "notes", "read", "allow");
    expect(draftOverrides(back)).toEqual([{ module: "notes", verb: "create", allowed: true }]);
  });
});

describe("rows, groups and columns", () => {
  it("Full allows all four, Read only View, Hide denies View", () => {
    const full = withSections(draft("Viewer"), ["financials"], "full");
    expect(draftOverrides(full).map((o) => [o.verb, o.allowed])).toEqual([
      ["create", true],
      ["update", true],
      ["delete", true],
    ]);
    const read = withSections(draft("Manager"), ["financials"], "read");
    expect(draftOverrides(read).map((o) => [o.verb, o.allowed])).toEqual([
      ["create", false],
      ["update", false],
      ["delete", false],
    ]);
    const hidden = withSections(read, ["financials"], "hide");
    expect(draftOverrides(hidden)).toEqual([
      { module: "financials", verb: "read", allowed: false },
    ]);
    expect(draftOverrides(withSections(hidden, ["financials"], "full"))).toEqual([]);
  });

  it("Reset clears the section, the choices under a denied View included", () => {
    const hidden = withSections(
      withCell(draft("Viewer"), "notes", "create", "allow"),
      ["notes"],
      "hide",
    );
    const reset = withSections(hidden, ["notes"], "reset");
    expect(draftOverrides(reset)).toEqual([]);
    expect(cellState(reset, "notes", "create").allowed).toBe(false);
  });

  it("a group changes only the rows it is given", () => {
    const changed = withSections(draft("Contributor"), ["boards", "checklists"], "hide");
    expect([...changedSections(changed)].sort()).toEqual(["boards", "checklists"]);
  });

  it("a column skips locked rows and stores only what differs from the level", () => {
    const start = withSections(draft("Contributor"), ["boards"], "hide");
    const allowed = withColumn(start, ["boards", "checklists", "financials"], "create", "allow");
    expect(draftOverrides(allowed)).toEqual([
      { module: "boards", verb: "read", allowed: false },
      { module: "financials", verb: "create", allowed: true },
    ]);
    expect(allowed.choices["boards:create"]).toBeUndefined();
    const denied = withColumn(start, ["checklists"], "create", "deny");
    expect(cellState(denied, "checklists", "create").override).toBe("deny");
    expect(draftOverrides(withColumn(denied, ["checklists"], "create", "default"))).toHaveLength(1);
  });

  it("denying the View column hides every row it is given", () => {
    const hidden = withColumn(draft("Manager"), OVERRIDABLE_MODULES, "read", "deny");
    expect(draftOverrides(hidden)).toHaveLength(OVERRIDABLE_MODULES.length);
  });
});

describe("levels and presets", () => {
  it("a new level keeps the overrides, and stops counting those it already gives", () => {
    const d = withCell(draft("Contributor"), "boards", "create", "deny");
    const granted = withCell(d, "boards", "delete", "allow");
    expect(draftOverrides({ ...granted, level: "Viewer" })).toEqual([
      { module: "boards", verb: "delete", allowed: true },
    ]);
    expect(draftOverrides({ ...granted, level: "Manager" })).toEqual([
      { module: "boards", verb: "create", allowed: false },
    ]);
    expect(draftOverrides({ ...granted, level: "Contributor" })).toHaveLength(2);
  });

  it("a preset sets its level and replaces every cell", () => {
    const preset = draftFromTemplate({
      defaultAccessLevel: "Viewer",
      overrides: [{ module: "decisions", verb: "create", allowed: true }],
    });
    expect(preset.level).toBe("Viewer");
    expect(draftOverrides(preset)).toEqual([
      { module: "decisions", verb: "create", allowed: true },
    ]);
  });

  it("someone with several titles has the highest of their levels", () => {
    expect(highestLevel(["Viewer", "Manager", "Contributor"])).toBe("Manager");
    expect(highestLevel(["Viewer"])).toBe("Viewer");
  });
});

describe("whether there is something to save", () => {
  const saved = draft("Contributor", { "boards:delete": "allow" });

  it("the level counts, and so does a different override", () => {
    expect(hasChanges(saved, saved)).toBe(false);
    expect(hasChanges(saved, { ...saved, level: "Viewer" })).toBe(true);
    expect(hasChanges(saved, withCell(saved, "boards", "delete", "default"))).toBe(true);
  });

  it("a change put back does not, nor one under a denied View that is never stored", () => {
    const there = withCell(saved, "notes", "create", "deny");
    expect(hasChanges(saved, withCell(there, "notes", "create", "allow"))).toBe(false);
    const hidden = withCell(saved, "notes", "read", "deny");
    expect(hasChanges(hidden, withCell(hidden, "notes", "create", "deny"))).toBe(false);
  });
});
