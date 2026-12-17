import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./import-graph";

/**
 * Guardrail (ADR-0096): a control takes its height from the named sizes in globals.css
 * (`min-h-control`, `size-mini`, `min-h-nav`, `h-shell`), which are small on a computer and large
 * on a phone or touch screen. A fixed height here would be the wrong size on one of the two.
 */
const CSS = readFileSync("src/app/globals.css", "utf8");

const FIXED = /(?<![\w-])(?:min-h|h|size)-(?:8|9|10|11|12)(?![\w./-])/g;

/** Not controls: shapes, pictures and lanes whose size is part of a drawing. File → how many. */
const DRAWN: Record<string, number> = {
  "src/app/(app)/settings/settings-primitives.tsx": 1, // the picture tile beside a title
  "src/components/ui/kanban/kanban-lanes.tsx": 1, // the edge that shows more lanes
  "src/components/ui/markup/markup-board.tsx": 2, // words typed on a shape
  "src/components/ui/rich-text/editor-surface.tsx": 1, // the loading bar
  "src/modules/bpmn/components/shape-node.tsx": 1, // words typed in a shape
  "src/modules/cross-links/components/sticky-color-picker.tsx": 1, // a paper colour
  "src/modules/cross-links/components/sticky-mark.tsx": 1, // the folded note
  "src/modules/financials/components/project-math/card-ui.tsx": 1, // the picture beside a figure
  "src/modules/financials/components/project-math/estimate-card.tsx": 1, // the range graph
  "src/modules/key-deliverables/components/gantt-board.tsx": 1, // the lane drawn behind bars
  "src/modules/meetings/components/action-items-table.tsx": 1, // the empty list's picture
  "src/modules/meetings/components/minutes-document.tsx": 1, // the logo on paper
  "src/modules/notes/components/notebook/block-list.tsx": 1, // the column divider
  "src/modules/notes/components/notebook/page-templates/template-chooser.tsx": 1, // the fade under a page preview
};

describe("compact sizes", () => {
  it("no control has a fixed height", () => {
    const found: Record<string, number> = {};
    for (const file of sourceFiles) {
      if (file.includes("/tests/") || !/\.tsx?$/.test(file)) continue;
      const count = readFileSync(file, "utf8").match(FIXED)?.length ?? 0;
      if (count > 0) found[file] = count;
    }
    expect(found).toEqual(DRAWN);
  });

  it("finds a fixed height and leaves the named sizes alone", () => {
    expect('"min-h-10 px-3" "h-11" "size-11"'.match(FIXED)).toHaveLength(3);
    expect("min-h-control size-mini h-shell h-1.5 max-h-80 h-1/2".match(FIXED)).toBeNull();
  });

  it.each([
    ["--control-h", "2rem", "2.5rem"],
    ["--control-mini-h", "1.75rem", "2.25rem"],
    ["--row-h-min", "2.25rem", "2.75rem"],
    ["--nav-h", "2.25rem", "2.75rem"],
    ["--shell-h", "3rem", "3.5rem"],
    ["--pad", "0.75rem", "1rem"],
    ["--text-sm", "0.75rem", "0.875rem"],
  ])("%s is %s on a computer and %s on a phone or touch screen", (name, computer, touch) => {
    const values = [...CSS.matchAll(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "gm"))].map(
      (match) => match[1],
    );
    expect(values.slice(0, 2)).toEqual([computer, touch]);
  });

  it("the large sizes are switched on in one place, for touch, narrow windows and print", () => {
    expect(CSS.match(/@media print, \(pointer: coarse\), \(max-width: 767px\)/g)).toHaveLength(1);
  });
});
