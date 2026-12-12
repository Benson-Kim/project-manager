import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MinutesDocument } from "@/modules/meetings/components/minutes-document";
import {
  LOOK_CLASS_MAPS,
  minutesLook,
  paperClasses,
} from "@/modules/meetings/components/minutes-look";
import {
  ACTION_ITEM_LAYOUTS,
  BUILT_IN_LAYOUT,
  LAYOUT_ALIGNMENTS,
  LAYOUT_HEADING_COLORS,
  LAYOUT_LINE_SPACINGS,
  LAYOUT_TEXT_SIZES,
  LAYOUT_TYPEFACES,
  PAGE_MARGINS,
  PRINT_PAGE_NAMES,
  parseLayoutJson,
  printPageName,
  type LayoutStyle,
  type MinutesLayout,
} from "@/modules/meetings/schemas/print-layout";
import { workspace } from "@/modules/meetings/tests/print-fixtures";

/**
 * Guardrail: a minutes print layout is data a user typed and stored, so it never becomes CSS. The
 * look is a closed set of choices turned into class names from fixed maps, the only style a print
 * page sets is its named @page rule, and nothing a layout carries reaches a style attribute.
 */

const ROOTS = ["src/modules/meetings", "src/app/(print)/projects/[id]/meetings"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "tests" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path.replaceAll("\\", "/")] : [];
  });
}

/** Every file that reads, renders or edits a print layout. */
const files = ROOTS.flatMap(sourceFiles)
  .map((path) => ({ path, text: readFileSync(path, "utf8") }))
  .filter(
    ({ path, text }) =>
      path.includes("(print)") ||
      /print-layout"|minutes-look"|<MinutesDocument|useMinutesLayout\(/.test(text),
  );

function* everyStyle(): Generator<LayoutStyle> {
  for (const typeface of LAYOUT_TYPEFACES)
    for (const textSize of LAYOUT_TEXT_SIZES)
      for (const lineSpacing of LAYOUT_LINE_SPACINGS)
        for (const headingColor of LAYOUT_HEADING_COLORS)
          for (const headerAlign of LAYOUT_ALIGNMENTS)
            for (const margins of PAGE_MARGINS)
              for (const actionItems of ACTION_ITEM_LAYOUTS)
                for (const flag of [false, true])
                  yield {
                    typeface,
                    textSize,
                    lineSpacing,
                    headingColor,
                    headerAlign,
                    margins,
                    actionItems,
                    numberedHeadings: flag,
                    sectionDividers: !flag,
                  };
}

/** Every class name the fixed maps hold, plus the few the look adds on its own. */
function mapClasses(node: unknown): string[] {
  if (typeof node === "string") return node.split(/\s+/).filter(Boolean);
  if (node && typeof node === "object") return Object.values(node).flatMap(mapClasses);
  return [];
}

describe("a minutes print layout never yields inline CSS", () => {
  it("reaches every file that handles a layout", () => {
    const paths = files.map(({ path }) => path);
    for (const file of [
      "src/modules/meetings/components/minutes-document.tsx",
      "src/modules/meetings/components/minutes-print-layout.tsx",
      "src/modules/meetings/components/minutes-print-view.tsx",
      "src/app/(print)/projects/[id]/meetings/[meetingId]/print/page.tsx",
    ]) {
      expect(paths).toContain(file);
    }
  });

  it("sets no style where a layout is handled but the page rule", () => {
    const styles = files.flatMap(({ path, text }) =>
      [...text.matchAll(/\bstyle=\{([^\n]*)/g)].map((match) => `${path}: ${match[1]}`),
    );
    expect(styles).toEqual([
      "src/modules/meetings/components/minutes-print-view.tsx: { page: printPageName(layout) }}",
    ]);
  });

  it("renders no stored markup where a layout is handled", () => {
    const raw = files.filter(({ text }) => text.includes("dangerouslySetInnerHTML"));
    expect(raw.map(({ path }) => path)).toEqual([]);
  });

  it("only ever names one of the page rules the stylesheet defines", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const named = new Set<string>();
    for (const style of everyStyle()) {
      for (const page of [
        BUILT_IN_LAYOUT.page,
        { size: "Letter", orientation: "landscape" } as const,
      ]) {
        named.add(printPageName({ ...BUILT_IN_LAYOUT, page, style }));
      }
    }
    expect([...named].filter((name) => !PRINT_PAGE_NAMES.includes(name))).toEqual([]);
    for (const name of PRINT_PAGE_NAMES) {
      expect(name).toMatch(/^minutes[A-Za-z]*$/);
      expect(css).toContain(`@page ${name} {`);
    }
  });

  it("takes every class of every look from the fixed maps", () => {
    const known = new Set([
      ...mapClasses(LOOK_CLASS_MAPS),
      "minutes-numbered",
      "flex",
      "flex-col",
      "gap-6",
      "border-t",
      "border-line",
      "pt-6",
    ]);
    const given = new Set<string>();
    for (const style of everyStyle()) {
      const look = minutesLook({ ...BUILT_IN_LAYOUT, style });
      for (const name of mapClasses({ ...look, actionItems: undefined })) given.add(name);
    }
    expect([...given].filter((name) => !known.has(name))).toEqual([]);
    expect([...given].filter((name) => /[;{}<>"'()]/.test(name))).toEqual([]);
  });

  it("keeps whatever a stored layout says out of every class and style", () => {
    const hostile = [
      'red; background:url("https://example.com/x")',
      "</style><script>alert(1)</script>",
      "expression(alert(1))",
      "font-serif text-[999px]",
    ];
    for (const text of hostile) {
      const layout: MinutesLayout = {
        ...BUILT_IN_LAYOUT,
        header: { ...BUILT_IN_LAYOUT.header, title: text },
        footer: { text, showPageNumbers: true },
        sections: BUILT_IN_LAYOUT.sections.map((s) => ({ ...s, heading: text })),
      };
      const markup = renderToStaticMarkup(
        createElement(MinutesDocument, {
          workspace: workspace(),
          layout,
          projectName: "Bridge works",
          today: "2026-03-10",
          rich: () => null,
        }),
      );
      expect(markup).not.toContain("style=");
      expect(markup).not.toContain("<script>");
      const classes = [...markup.matchAll(/class="([^"]*)"/g)].map((match) => match[1]);
      for (const value of classes) expect(value).not.toContain(text);
      expect(paperClasses(layout)).not.toContain(text);
    }
  });

  it("refuses a stored look that tries to carry CSS", () => {
    for (const style of [
      { headingColor: "red; display:none" },
      { typeface: "Arial" },
      { margins: "0" },
      { css: "body{}" },
    ]) {
      expect(parseLayoutJson(JSON.stringify({ ...BUILT_IN_LAYOUT, style }))).toBeNull();
    }
  });
});
