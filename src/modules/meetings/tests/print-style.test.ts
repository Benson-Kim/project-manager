import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { minutesLook, paperClasses } from "../components/minutes-look";
import {
  BUILT_IN_LAYOUT,
  PAGE_MARGINS,
  PAGE_ORIENTATIONS,
  PAGE_SIZES,
  printPageName,
  setStyle,
  type LayoutStyle,
  type MinutesLayout,
} from "../schemas/print-layout";
import { render, workspace } from "./print-fixtures";

const styled = (style: LayoutStyle, layout: MinutesLayout = BUILT_IN_LAYOUT) =>
  setStyle(layout, style);

/** The opening tag of the element carrying a test id, with its attributes. */
function tagOf(markup: string, attribute: string): string {
  const at = markup.indexOf(attribute);
  expect(at, attribute).toBeGreaterThanOrEqual(0);
  return markup.slice(markup.lastIndexOf("<", at), markup.indexOf(">", at) + 1);
}

const rootTag = (markup: string) => tagOf(markup, 'data-testid="printed-minutes"');

describe("the look of the printed minutes", () => {
  it("prints as before when the layout chose no look", () => {
    const root = rootTag(render(BUILT_IN_LAYOUT));
    expect(root).toContain("font-sans");
    expect(root).toContain("text-sm");
    expect(root).toContain("leading-normal");
    expect(root).not.toContain("minutes-numbered");
  });

  it.each([
    [{ typeface: "serif" }, "font-serif"],
    [{ typeface: "mono" }, "font-mono"],
    [{ textSize: "small" }, "text-xs"],
    [{ textSize: "large" }, "text-base"],
    [{ lineSpacing: "tight" }, "leading-snug"],
    [{ lineSpacing: "relaxed" }, "leading-relaxed"],
    [{ numberedHeadings: true }, "minutes-numbered"],
  ] as Array<[LayoutStyle, string]>)("puts %o on the document as %s", (style, className) => {
    expect(rootTag(render(styled(style)))).toContain(className);
  });

  it("colours every section heading and the title from the palette", () => {
    const markup = render(styled({ headingColor: "green" }));
    expect(tagOf(markup, "<h1")).toContain("text-tone-green-ink");
    const headings = markup.match(/<h2[^>]*data-minutes-heading[^>]*>/g) ?? [];
    expect(headings.length).toBeGreaterThan(3);
    for (const heading of headings) expect(heading).toContain("text-tone-green-ink");
  });

  it("sizes the headings with the text", () => {
    const markup = render(styled({ textSize: "large" }));
    expect(tagOf(markup, "<h1")).toContain("text-3xl");
    expect(tagOf(markup, "data-minutes-heading")).toContain("text-lg");
  });

  it("aligns the title block as asked", () => {
    expect(
      tagOf(render(styled({ headerAlign: "center" })), 'data-testid="print-header"'),
    ).toContain("text-center");
    expect(tagOf(render(styled({ headerAlign: "right" })), 'data-testid="print-header"')).toContain(
      "text-right",
    );
    expect(tagOf(render(BUILT_IN_LAYOUT), 'data-testid="print-header"')).not.toMatch(
      /text-(center|right)/,
    );
  });

  it("marks each section heading for the numbers, and not the people blocks", () => {
    const markup = render(styled({ numberedHeadings: true }));
    expect((markup.match(/<h2[^>]*data-minutes-heading/g) ?? []).length).toBeGreaterThan(3);
    expect(markup).toMatch(/<h2[^>]*data-minutes-heading[^>]*>Risks raised<\/h2>/);
    expect(markup).not.toMatch(/<h2[^>]*data-minutes-heading[^>]*>Present<\/h2>/);
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(".minutes-numbered [data-minutes-heading]::before {");
  });

  it("draws a line between sections, never above the first", () => {
    const markup = render(styled({ sectionDividers: true }));
    const sections = markup.match(/<div[^>]*data-minutes-section="[^"]+"[^>]*>/g) ?? [];
    expect(sections.length).toBeGreaterThan(3);
    expect(sections[0]).not.toContain("border-t");
    for (const section of sections.slice(1)) expect(section).toContain("border-t");
    const plain = render(BUILT_IN_LAYOUT).match(/<div[^>]*data-minutes-section="[^"]+"[^>]*>/g);
    for (const section of plain ?? []) expect(section).not.toContain("border-t");
  });

  it("lists the action items instead of a table when asked, with the same fields", () => {
    const markup = render(styled({ actionItems: "list" }));
    expect(markup).not.toContain("<table");
    expect(markup).toMatch(/<ul[^>]*data-testid="print-actions"/);
    expect(markup).toContain("Send the revised budget");
    expect(markup).toContain("Person responsible: Gary Cantrall");
    expect(markup).toContain("Due date: 2026-03-20");
    expect(markup).toContain('data-testid="print-follow-up"');
    expect(markup).toContain("Book the venue");
  });

  it("leaves out a hidden field from the list too", () => {
    const layout = styled({ actionItems: "list" });
    const markup = render({ ...layout, fields: { personResponsible: false, followUps: false } });
    expect(markup).not.toContain("Person responsible:");
    expect(markup).not.toContain('data-testid="print-follow-up"');
  });

  it("gives rich text the document's size and spacing on paper", () => {
    const css = readFileSync("src/app/globals.css", "utf8").replace(/\r\n/g, "\n");
    expect(css).toMatch(
      /\[data-minutes-document\] \.rich-text \{\n {2}font-size: inherit;\n {2}line-height: inherit;/,
    );
  });

  it("never writes the look into a style attribute", () => {
    const every: LayoutStyle = {
      typeface: "serif",
      textSize: "large",
      lineSpacing: "relaxed",
      headingColor: "purple",
      headerAlign: "center",
      margins: "wide",
      numberedHeadings: true,
      sectionDividers: true,
      actionItems: "list",
    };
    expect(render(styled(every))).not.toContain("style=");
    expect(render(styled(every), workspace())).not.toContain("style=");
  });
});

describe("the margins are the printed page's", () => {
  /** "15mm 12mm" or "8mm" from the @page rule, as [vertical, horizontal]. */
  function pageMargin(css: string, name: string): [string, string] {
    const start = css.indexOf(`@page ${name} {`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    const rule = css.slice(start, css.indexOf("}", start));
    const [vertical, horizontal = vertical] = /margin: ([^;]+);/.exec(rule)![1].split(" ");
    return [vertical, horizontal];
  }

  it("shows on screen the margins each named page prints with", () => {
    const css = readFileSync("src/app/globals.css", "utf8").replace(/\r\n/g, "\n");
    for (const size of PAGE_SIZES) {
      for (const orientation of PAGE_ORIENTATIONS) {
        for (const margins of PAGE_MARGINS) {
          for (const showPageNumbers of [false, true]) {
            const layout = styled(
              { margins },
              {
                ...BUILT_IN_LAYOUT,
                page: { size, orientation },
                footer: { text: "", showPageNumbers },
              },
            );
            const [vertical, horizontal] = pageMargin(css, printPageName(layout));
            const paper = paperClasses(layout);
            expect(paper, printPageName(layout)).toContain(`py-[${vertical}]`);
            expect(paper, printPageName(layout)).toContain(`px-[${horizontal}]`);
          }
        }
      }
    }
  });

  it("changes the page rule, not only the screen", () => {
    expect(printPageName(styled({ margins: "narrow" }))).toBe("minutesNarrow");
    expect(printPageName(styled({ margins: "wide" }))).toBe("minutesWide");
    expect(printPageName(styled({ margins: "normal" }))).toBe("minutes");
  });

  it("shows the paper as wide as the printed page, and drops the sheet on paper", () => {
    const landscape = {
      ...BUILT_IN_LAYOUT,
      page: { size: "A4", orientation: "landscape" },
    } as const;
    expect(paperClasses(BUILT_IN_LAYOUT)).toContain("w-[210mm]");
    expect(paperClasses(landscape)).toContain("w-[297mm]");
    expect(
      paperClasses({ ...BUILT_IN_LAYOUT, page: { size: "Letter", orientation: "portrait" } }),
    ).toContain("w-[216mm]");
    expect(paperClasses(BUILT_IN_LAYOUT)).toContain("print:p-0");
    expect(paperClasses(BUILT_IN_LAYOUT)).toContain("print:w-auto");
  });

  it("looks the same wherever it is rendered", () => {
    expect(minutesLook(styled({ typeface: "serif" }))).toEqual(
      minutesLook(JSON.parse(JSON.stringify(styled({ typeface: "serif" })))),
    );
  });
});
