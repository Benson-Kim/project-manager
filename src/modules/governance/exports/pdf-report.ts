import { PdfWriter, textWidth, type TableColumn } from "@/lib/pdf";
import { buildReportDocument, type ReportDocument } from "./report-document";
import type { GovernanceSettings } from "../schemas/settings";
import type {
  GovernanceReportDetail,
  ReportApproval,
  ReportDistribution,
  ReportRevision,
} from "../schemas/report";

/**
 * The A4 PDF export, on the writer `src/lib/pdf.ts` already provides — the one the financial
 * report and the requirement register print through. It walks the same block list the Word export
 * walks, so the two outputs of a report never drift apart.
 */

/** Turn a block's DXA widths into the points the PDF writer's columns take. */
function columns(head: readonly string[], widths: readonly number[]): TableColumn[] {
  const total = widths.reduce((sum, width) => sum + width, 0) || 1;
  return head.map((header, index) => ({
    header,
    width: ((widths[index] ?? total / head.length) / total) * 523,
  }));
}

/**
 * The contents list, with the page each section starts on. The numbers come from a first pass
 * over the same blocks: a page number takes no line of its own, so the second pass lays the
 * document out exactly as the first one did and the numbers it prints are the ones that hold.
 */
function contentsList(
  writer: PdfWriter,
  block: Extract<ReportDocument["blocks"][number], { kind: "contents" }>,
  pageOf: ReadonlyMap<string, number>,
): void {
  writer.heading(block.heading, 1);
  for (const entry of block.entries) {
    const size = 10;
    const leading = size * 1.6;
    writer.ensure(leading);
    writer.y -= leading;
    writer.text(entry.text, writer.margin + (entry.level === 2 ? 14 : 0), writer.y, size);
    const page = pageOf.get(entry.anchor);
    if (page !== undefined) {
      const label = String(page);
      const right = writer.margin + writer.contentWidth - textWidth(label, size);
      writer.text(label, right, writer.y, size);
    }
  }
  writer.y -= 8;
}

function renderBlocks(
  writer: PdfWriter,
  document: ReportDocument,
  pageOf: Map<string, number>,
  recordPages: boolean,
): void {
  for (const block of document.blocks) {
    switch (block.kind) {
      case "title":
        writer.paragraph(block.text, 18, true, 8);
        break;
      case "heading":
        writer.heading(block.text, block.level);
        if (recordPages && block.anchor) pageOf.set(block.anchor, writer.pageNumber);
        break;
      case "contents":
        contentsList(writer, block, pageOf);
        break;
      case "paragraph":
        writer.paragraph(block.text, 9.5, false, 6);
        break;
      case "fields":
        if (block.caption) writer.paragraph(block.caption, 9, true, 3);
        for (const [label, value] of block.entries) writer.field(label, value);
        writer.y -= 4;
        break;
      case "table":
        if (block.caption) writer.paragraph(block.caption, 9, true, 3);
        writer.table(columns(block.head, block.widths), block.rows);
        break;
      case "pageBreak":
        writer.newPage();
        break;
    }
  }
}

/** Render one governance report as an A4 PDF. */
export function renderReportPdf(
  report: GovernanceReportDetail,
  settings: GovernanceSettings,
  revisions: readonly ReportRevision[],
  approvals: readonly ReportApproval[],
  distribution: readonly ReportDistribution[],
): Uint8Array {
  const document = buildReportDocument(report, settings, revisions, approvals, distribution);
  const pageOf = new Map<string, number>();
  renderBlocks(
    new PdfWriter({ title: document.title, footer: document.footerText }),
    document,
    pageOf,
    true,
  );
  const writer = new PdfWriter({ title: document.title, footer: document.footerText });
  renderBlocks(writer, document, pageOf, false);
  return writer.toBytes();
}
