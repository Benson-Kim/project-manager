import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./import-graph";

/**
 * Guardrail (ADR-0097): a dropdown that shows a name or a value only picks one. New, Rename,
 * Delete and the like are buttons beside it (`RowActions`), and what does not fit is behind a ⋮
 * that is always in view.
 */
const components = sourceFiles.filter((file) => file.endsWith(".tsx") && !file.includes("/tests/"));

const MENUS = /<(Menu|MoreMenu)\b[\s\S]*?<\/\1>/g;
const ACTS = /\b(?:new|rename|edit|delete|remove|create|add)[A-Z]?\w*\b/i;

/** Menus with a word or a name on them, and whether an item acts instead of picking. */
function actingItems(source: string): string[] {
  return [...source.matchAll(MENUS)]
    .filter((menu) => menu[1] === "Menu" && menu[0].includes("<Chevron"))
    .flatMap((menu) => [
      ...menu[0].matchAll(/<Menu(?:Button|Link)\b[\s\S]*?<\/Menu(?:Button|Link)>/g),
    ])
    .map((item) => item[0])
    .filter(
      (item) => !item.includes("checked=") && ACTS.test(item.replace(/className="[^"]*"/g, "")),
    );
}

/** A control that stays unseen until the pointer is over it and opens a menu. */
function hiddenMenus(source: string): string[] {
  return [...source.matchAll(MENUS)]
    .map((menu) => menu[0])
    .filter((menu) => /opacity-0|Reveal\b/.test(menu.slice(0, menu.indexOf("<MenuButton"))));
}

describe("actions in view", () => {
  it("no dropdown that shows a name or a value also holds New, Rename or Delete", () => {
    const found = components.filter((file) => actingItems(readFileSync(file, "utf8")).length > 0);
    expect(found).toEqual([]);
  });

  it("no ⋮ is hidden until hover", () => {
    const found = components.filter((file) => hiddenMenus(readFileSync(file, "utf8")).length > 0);
    expect(found).toEqual([]);
  });

  it("the record switcher only takes records: its actions go to RowActions", () => {
    const source = readFileSync("src/components/ui/record-switcher.tsx", "utf8");
    expect(source.match(/<MenuLink|<MenuButton/g)).toEqual(["<MenuLink"]);
    expect(source).toContain("<RowActions actions={actions}");
  });

  it("a page's bar is the shared Toolbar, so every page lines up the same way", () => {
    // Bars of drawing and text tools, which float over a surface or belong to an editor.
    const own = [
      "src/components/ui/markup/markup-board.tsx",
      "src/components/ui/rich-text/editor-toolbar.tsx",
      "src/components/ui/toolbar.tsx",
      "src/modules/bpmn/components/bpmn-board.tsx",
      "src/modules/key-deliverables/components/wbs-toolbar.tsx",
    ];
    const found = components.filter((file) =>
      readFileSync(file, "utf8").includes('role="toolbar"'),
    );
    expect(found.filter((file) => !own.includes(file))).toEqual([]);
  });

  it("recognises the two patterns it refuses", () => {
    const menu = (item: string, trigger = "<Chevron />") =>
      `<Menu label="x" trigger={${trigger}}>${item}</Menu>`;
    expect(actingItems(menu("<MenuButton onClick={rename}>{M.rename}</MenuButton>"))).toHaveLength(
      1,
    );
    expect(actingItems(menu("<MenuButton checked={on}>{each.name}</MenuButton>"))).toHaveLength(0);
    expect(
      hiddenMenus('<Menu triggerClassName="opacity-0"><MenuButton>a</MenuButton></Menu>'),
    ).toHaveLength(1);
  });
});
