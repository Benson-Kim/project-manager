import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: the app shell draws the page's one <main>. A layout, page or component inside it
 * that draws another gives screen-reader users two "main content" regions, one inside the other.
 * Print views live outside the shell and own their <main>.
 */
const INSIDE_SHELL = ["src/app/(app)", "src/modules", "src/components"];
const OWNS_MAIN = new Set([
  "src/app/(app)/layout.tsx",
  "src/components/shell/app-shell.tsx",
  "src/components/ui/print-page-bar.tsx",
  "src/modules/meetings/components/minutes-print-view.tsx",
  "src/modules/notes/components/notebook-print.tsx",
]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

const withoutComments = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ");

describe("one main landmark per page", () => {
  const files = INSIDE_SHELL.flatMap(tsxFiles);

  it("only the shell and the print views draw a <main>", () => {
    const drawsMain = files.filter(
      (path) => /<main[\s>]|role="main"/.test(withoutComments(path)) && !OWNS_MAIN.has(path),
    );
    expect(drawsMain).toEqual([]);
  });

  it("the files that own one still do", () => {
    for (const path of OWNS_MAIN) expect(withoutComments(path)).toMatch(/<main[\s>]/);
  });
});
