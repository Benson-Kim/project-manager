import { describe, expect, it } from "vitest";
import { REPORT_TYPES } from "../schemas/report";
import { anchorLink, heading } from "@/lib/docx/ooxml";
import { buildReportDocument } from "../exports/report-document";
import { renderReportPdf } from "../exports/pdf-report";
import {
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
    const sections = document.blocks.flatMap((block) =>
      block.kind === "heading" && block.level !== 3 ? [block] : [],
    );
    expect(entries.map((entry) => entry.text)).toEqual(sections.map((section) => section.text));
    expect(entries.map((entry) => entry.anchor)).toEqual(sections.map((section) => section.anchor));
    expect(entries.length).toBeGreaterThan(3);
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

    const line = anchorLink("Business case", "s7_business_case", { indent: 360 });
    expect(line).toContain('<w:hyperlink w:anchor="s7_business_case">');
    expect(line).toContain('<w:ind w:left="360"/>');
    expect(line).toContain('<w:u w:val="single"/>');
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
