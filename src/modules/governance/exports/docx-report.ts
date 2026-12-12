import { buildDocx } from "@/lib/docx/package";
import {
  CONTENT_WIDTH,
  contentsLine,
  definitionTable,
  heading,
  pageBreak,
  paragraph,
  table,
  title,
} from "@/lib/docx/ooxml";
import { reportPageNumbers } from "./pdf-report";
import { buildReportDocument, type ReportDocument } from "./report-document";
import type { GovernanceSettings } from "../schemas/settings";
import type {
  GovernanceReportDetail,
  ReportApproval,
  ReportDistribution,
  ReportRevision,
} from "../schemas/report";

/**
 * The Word export. It walks the block list `report-document.ts` built and renders each block with
 * the OpenXML primitives, so the `.docx` and the PDF print the same document in the same order.
 * No third-party package is involved (ADR-0014): the writer under `src/lib/docx/` is our own.
 */

/** Scale a block's column widths so they fill the page, whatever they add up to. */
function fitWidths(widths: readonly number[]): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total <= 0) return widths.map(() => Math.floor(CONTENT_WIDTH / Math.max(widths.length, 1)));
  return widths.map((width) => Math.max(400, Math.round((width / total) * CONTENT_WIDTH)));
}

function renderBlocks(document: ReportDocument): string {
  const parts: string[] = [];
  const pageOf = reportPageNumbers(document);
  // The two marks of a pair share an id, and every pair in one file needs its own.
  let markId = 1;
  for (const block of document.blocks) {
    switch (block.kind) {
      case "title":
        parts.push(title(block.text));
        break;
      case "heading":
        parts.push(
          heading(
            block.text,
            block.level,
            block.anchor ? { name: block.anchor, id: markId++ } : undefined,
          ),
        );
        break;
      case "contents":
        parts.push(heading(block.heading, 1));
        for (const entry of block.entries) {
          parts.push(
            contentsLine(entry.text, entry.anchor, pageOf.get(entry.anchor) ?? null, {
              indent: (entry.level - 1) * 360,
              bold: entry.level === 1,
            }),
          );
        }
        parts.push(paragraph(""));
        break;
      case "paragraph":
        parts.push(paragraph(block.text, block.muted ? { italic: true, color: "595959" } : {}));
        break;
      case "fields":
        parts.push(definitionTable(block.entries, block.caption));
        break;
      case "table":
        parts.push(
          table(block.rows, {
            widths: fitWidths(block.widths),
            head: block.head,
            caption: block.caption,
          }),
        );
        break;
      case "pageBreak":
        parts.push(pageBreak());
        break;
    }
  }
  return parts.join("");
}

/** Render one governance report as a Word file. */
export function renderReportDocx(
  report: GovernanceReportDetail,
  settings: GovernanceSettings,
  revisions: readonly ReportRevision[],
  approvals: readonly ReportApproval[],
  distribution: readonly ReportDistribution[],
): Buffer {
  const document = buildReportDocument(report, settings, revisions, approvals, distribution);
  return buildDocx({
    body: renderBlocks(document),
    headerText: document.headerText,
    footerText: document.footerText,
    title: document.title,
    author: document.author,
  });
}
