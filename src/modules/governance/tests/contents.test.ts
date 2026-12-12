import { describe, expect, it } from "vitest";
import { REPORT_TYPES } from "../schemas/report";
import { contentsLine, heading } from "@/lib/docx/ooxml";
import { buildReportDocument } from "../exports/report-document";
import { renderReportPdf, reportLayout, reportPageNumbers } from "../exports/pdf-report";
import {
  draftBodyOf,
  testApprovals,
  testDistribution,
  testReport,
  testRevisions,
  testSettings,
} from "./report-fixture";

/**
 * A board reads these documents back to front and sideways, so each one opens with a list of what
 * is in it. The list is built from the document's own sections rather than written out a second
 * time, and these tests hold it to that: nothing in the list that is not a section, no section
 * left out, and a working way to reach each one in all three outputs.
 */

function documentOf(reportType: (typeof REPORT_TYPES)[number]) {
  return buildReportDocument(
    testReport(reportType),
    testSettings,
    testRevisions,
    testApprovals,
    testDistribution,
  );
}

describe("the contents list", () => {
  it.each(REPORT_TYPES)("names every section of %s, in the order they are printed", (type) => {
    const document = documentOf(type);
    expect(
      document.blocks.filter((block) => block.kind === "contents"),
      "one contents list, not none and not two",
    ).toHaveLength(1);

    const entries = document.blocks.flatMap((block) =>
      block.kind === "contents" ? block.entries : [],
    );
    const sections = document.blocks.flatMap((block) => (block.kind === "heading" ? [block] : []));
    expect(entries.map((entry) => entry.text)).toEqual(sections.map((section) => section.text));
    expect(entries.map((entry) => entry.anchor)).toEqual(sections.map((section) => section.anchor));
    expect(entries.length).toBeGreaterThan(3);
  });

  it("lists every rank of heading, each at its own depth", () => {
    const document = documentOf("PID");
    const entries = document.blocks.flatMap((block) =>
      block.kind === "contents" ? block.entries : [],
    );
    const headings = document.blocks.flatMap((block) => (block.kind === "heading" ? [block] : []));
    expect(
      headings.some((block) => block.level === 3),
      "the fixture has third-rank headings",
    ).toBe(true);
    const top = Math.min(...headings.map((block) => block.level));
    entries.forEach((entry, i) => expect(entry.level).toBe(headings[i]!.level - top + 1));
  });

  it.each(REPORT_TYPES)("points each line of %s at one section of its own", (type) => {
    const entries = documentOf(type).blocks.flatMap((block) =>
      block.kind === "contents" ? block.entries : [],
    );
    const anchors = entries.map((entry) => entry.anchor);
    expect(new Set(anchors).size, "no two sections share a name").toBe(anchors.length);
    for (const anchor of anchors) {
      expect(anchor, "a name Word and the browser both accept").toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
      expect(anchor.length).toBeLessThanOrEqual(40);
    }
  });

  it("stands between the cover and the body, on a page of its own", () => {
    const blocks = documentOf("PID").blocks;
    const at = blocks.findIndex((block) => block.kind === "contents");
    expect(blocks[at - 1]!.kind, "the cover ends before it").toBe("pageBreak");
    expect(blocks[at + 1]!.kind, "the body starts after it").toBe("pageBreak");
    const firstSection = blocks.findIndex((block) => block.kind === "heading");
    expect(firstSection, "the cover's own sections are listed too").toBeLessThan(at);
  });

  it("marks a heading in Word, and links a line to that mark", () => {
    const marked = heading("Business case", 2, { name: "s7_business_case", id: 4 });
    expect(marked).toContain('<w:bookmarkStart w:id="4" w:name="s7_business_case"/>');
    expect(marked).toContain('<w:bookmarkEnd w:id="4"/>');
    expect(marked).toContain("Business case");
    expect(heading("Business case", 2), "an unmarked heading is left as it was").not.toContain(
      "bookmark",
    );

    const line = contentsLine("Business case", "s7_business_case", 5, { indent: 360 });
    expect(line).toContain('<w:hyperlink w:anchor="s7_business_case">');
    expect(line, "indented, and wrapping short of the numbers").toMatch(
      /<w:ind w:left="360" w:right="\d+"\/>/,
    );
    expect(
      contentsLine("Overview", "s1_overview", 2, { bold: true }),
      "a top-rank line in bold",
    ).toContain("<w:b/>");
    expect(line, "dot leaders out to the number").toContain('w:leader="dot"');
    expect(line, "a number Word works out again").toContain("PAGEREF s7_business_case \\h");
    expect(line, "and shows until it does").toContain(">5</w:t>");
    expect(line).toContain('w:fldCharType="end"');
  });

  it("follows a section the author starts on a new page", () => {
    const pages = (newPageBefore: string[]) => {
      const body = { ...draftBodyOf("PID"), newPageBefore };
      const document = buildReportDocument(
        testReport("PID", { body }),
        testSettings,
        testRevisions,
        testApprovals,
        testDistribution,
      );
      const anchorOf = (text: string) =>
        document.blocks.flatMap((block) =>
          block.kind === "heading" && block.text === text ? [block.anchor!] : [],
        )[0]!;
      const pageOf = reportPageNumbers(document);
      return {
        blocks: document.blocks,
        approach: pageOf.get(anchorOf("Project approach"))!,
        tailoring: pageOf.get(anchorOf("Tailoring"))!,
        definition: pageOf.get(anchorOf("Project definition"))!,
      };
    };
    const plain = pages([]);
    const pushed = pages(["projectApproach"]);
    const at = pushed.blocks.findIndex(
      (block) => block.kind === "heading" && block.text === "Project approach",
    );
    expect(pushed.blocks[at - 1]!.kind).toBe("pageBreak");
    expect(pushed.approach, "the section moves to the next page").toBe(plain.approach + 1);
    expect(pushed.tailoring, "and everything after it follows").toBeGreaterThan(plain.tailoring);
    expect(pushed.definition, "nothing before it moves").toBe(plain.definition);

    const first = pages(["projectDefinition"]);
    expect(first.definition, "the body's first section is on a fresh page already").toBe(
      plain.definition,
    );
  });

  it("prints the page each section starts on in the PDF", () => {
    const bytes = renderReportPdf(
      testReport("PID"),
      testSettings,
      testRevisions,
      testApprovals,
      testDistribution,
    );
    const pdf = Buffer.from(bytes).toString("latin1");
    expect(pdf).toContain("(Table of contents)");
    // The body begins on the third page: the cover, then the list, then the first section.
    expect(pdf).toMatch(/\(3\) Tj/);
  });

  it("links each contents line to its heading in the PDF, and lists them as bookmarks", () => {
    const pdf = Buffer.from(
      renderReportPdf(
        testReport("PID"),
        testSettings,
        testRevisions,
        testApprovals,
        testDistribution,
      ),
    ).toString("latin1");
    const entries = documentOf("PID").blocks.flatMap((block) =>
      block.kind === "contents" ? block.entries : [],
    );
    const links = pdf.match(/\/Subtype \/Link [^>]*\/Dest \[\d+ 0 R \/XYZ 0 [\d.]+ 0\]/g) ?? [];
    expect(links, "one link per line").toHaveLength(entries.length);
    expect(pdf).not.toContain("/URI");
    expect(pdf, "the reader opens with its bookmarks panel").toContain("/PageMode /UseOutlines");
    expect(pdf.match(/\/Parent \d+ 0 R \/Dest/g) ?? [], "one bookmark per line").toHaveLength(
      entries.length,
    );
    expect(pdf, "dot leaders run to the numbers").toMatch(/\( \. \. \. /);
  });

  it("knows which blocks open a page, for the print view to break before", () => {
    const document = documentOf("PID");
    const starts = reportLayout(document).pageStarts;
    const contents = document.blocks.findIndex((block) => block.kind === "contents");
    expect(starts.has(contents), "the list opens the page after the cover").toBe(true);
    expect(starts.has(contents + 2), "and the body opens the one after it").toBe(true);
    expect(starts.has(0)).toBe(false);
  });

  it("renders the same PDF twice for the same report", () => {
    const render = () =>
      Buffer.from(
        renderReportPdf(
          testReport("ESR"),
          testSettings,
          testRevisions,
          testApprovals,
          testDistribution,
        ),
      );
    expect(render()).toEqual(render());
  });
});
