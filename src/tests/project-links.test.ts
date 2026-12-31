import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { projectOverviewHref } from "@/modules/projects/project-links";

/**
 * Guardrail: wherever a cross-project list shows which project a record belongs
 * to, that name reaches the project's Overview.
 *
 * The navigation itself cannot be proven here — nothing browser-shaped runs in
 * this workspace — so what is held is the construction it depends on. Two ways
 * this breaks read as working code. A link dropped into a clickable row also
 * fires the row's own `onOpen` unless the click stops at the link, and the two
 * race to different pages; inside a card's button it is not a link at all to a
 * screen reader. And a name left as plain text in a column with no `edit` is a
 * dead end that looks fine, because a cell the actor may edit renders the editor
 * instead of `render` — the link only ever shows on the rows that have no editor.
 */

const LINK = "src/components/ui/project-link.tsx";
const SECTIONS = "src/components/shell/project-sections.ts";

/** Every list that shows a project name it does not own. */
const CROSS_PROJECT_LISTS = [
  "src/components/ui/data-view/columns.tsx",
  "src/modules/notes/components/notes-view.tsx",
  "src/modules/boards/components/boards-list.tsx",
  "src/modules/boards/components/board-workspace.tsx",
  "src/modules/todo-items/components/todo-view.tsx",
  "src/modules/daily-activities/components/daily-activities-view.tsx",
  "src/modules/governance/components/portfolio-health-strip.tsx",
  "src/modules/governance/components/portfolio-reports-hub.tsx",
  "src/modules/governance/components/project-panel-card.tsx",
];

const source = (path: string) => readFileSync(path, "utf8");

describe("a project's Overview has one href", () => {
  it("is built from the project id alone", () => {
    expect(projectOverviewHref(42)).toBe("/projects/42");
  });

  it("is what the project nav's section href resolves to", () => {
    expect(source(SECTIONS)).toContain("projectOverviewHref");
  });
});

describe("the project link survives a clickable row", () => {
  it("stops the click reaching the row underneath", () => {
    expect(source(LINK)).toContain("stopPropagation");
  });

  it("falls back to plain text when the record has no project", () => {
    expect(source(LINK)).toContain("projectId === null");
  });

  it("is never nested in a card's button: the card's button sits behind its content", () => {
    const shell = source("src/components/ui/data-view/data-view.tsx").replace(/\r\n/g, "\n");
    const body = shell.slice(shell.indexOf("function DataRowShell("));
    expect(body).not.toMatch(/Tag = onOpen \? "button"/);
    expect(body).toMatch(/<button\s+type="button"\s+aria-labelledby=\{contentId\}[^>]*\/>/);
    expect(body).toMatch(/<div id=\{contentId\} className="relative">\s*\{children\}/);
    expect(body).toContain('closest("a")');
  });

  it("keeps Enter on the link from also opening the row", async () => {
    const { isEditableTarget } = await import("@/components/ui/data-view/datasheet");
    expect(isEditableTarget({ tagName: "A" })).toBe(true);
  });
});

describe("every cross-project list links the project name", () => {
  for (const path of CROSS_PROJECT_LISTS) {
    it(`${path} renders the name through the shared link`, () => {
      const text = source(path);
      expect(text).toContain("ProjectLink");
      expect(text).toMatch(/<ProjectLink projectId=\{[^}]*ProjectId\}/);
    });
  }
});

describe("the Projects list", () => {
  it("shows each project's name as a link to its Overview, never an editor", () => {
    const text = source("src/modules/projects/components/projects-view.tsx");
    const nameColumn = text.slice(
      text.indexOf('key: "ProjectName"'),
      text.indexOf('key: "ProjectStatus"'),
    );
    expect(nameColumn).toContain("editable: () => false");
    expect(nameColumn).toMatch(/<ProjectLink projectId={r.ProjectId}/);
  });
});
