import { PdfWriter, textWidth, wrapText, type TableColumn } from "@/lib/pdf";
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

/** How far a contents line of each depth is indented, in points. */
const CONTENTS_INDENT = { 1: 0, 2: 14, 3: 28 } as const;

/**
 * The contents list, as a word processor prints one: each heading's name, dot leaders across to
 * the right margin and the page it starts on, the whole line a link to that heading. A long name
 * wraps short of the numbers, which sit on its last line. The numbers come from a first pass over
 * the same blocks: a page number takes no line of its own, so the second pass lays the document
 * out exactly as the first one did and the numbers it prints are the ones that hold.
 */
function contentsList(
  writer: PdfWriter,
  block: Extract<ReportDocument["blocks"][number], { kind: "contents" }>,
  pageOf: ReadonlyMap<string, number>,
): void {
  const size = 10;
  const leading = size * 1.45;
  const numberRoom = 30;
  const dot = textWidth(" .", size);
  writer.heading(block.heading, 1);
  for (const entry of block.entries) {
    const bold = entry.level === 1;
    const left = writer.margin + CONTENTS_INDENT[entry.level];
    const right = writer.margin + writer.contentWidth;
    const lines = wrapText(entry.text, right - numberRoom - left, size, bold);
    if (bold) writer.y -= 4;
    writer.ensure(leading * lines.length);
    const top = writer.y;
    lines.forEach((line) => {
      writer.y -= leading;
      writer.text(line, left, writer.y, size, bold);
    });
    const page = pageOf.get(entry.anchor);
    const label = page === undefined ? "" : String(page);
    const numberLeft = right - textWidth(label, size);
    const lineEnd = left + textWidth(lines[lines.length - 1] ?? "", size, bold);
    const dots = Math.floor((numberLeft - 4 - (lineEnd + 4)) / dot);
    if (dots > 0) writer.text(" .".repeat(dots), numberLeft - 4 - dots * dot, writer.y, size);
    if (label !== "") writer.text(label, numberLeft, writer.y, size);
    writer.link(entry.anchor, left, writer.y - size * 0.3, right - left, top - writer.y);
  }
  writer.y -= 8;
}

/** What the first pass learns: each heading's page, and the blocks that start a new page. */
export interface ReportLayout {
  pageOf: Map<string, number>;
  /** Indexes into the document's blocks of those that open a page, the first page aside. */
  pageStarts: Set<number>;
}

function renderBlocks(
  writer: PdfWriter,
  document: ReportDocument,
  layout: ReportLayout,
  recordPages: boolean,
): void {
  document.blocks.forEach((block, index) => {
    const before = writer.pageNumber;
    writer.beginBlock();
    switch (block.kind) {
      case "title":
        writer.paragraph(block.text, 18, true, 8);
        break;
      case "heading":
        writer.heading(block.text, block.level, 6, block.anchor);
        if (recordPages && block.anchor) layout.pageOf.set(block.anchor, writer.pageNumber);
        break;
      case "contents":
        contentsList(writer, block, layout.pageOf);
        writer.setOutline(
          block.entries.map((entry) => ({
            title: entry.text,
            dest: entry.anchor,
            level: entry.level,
          })),
        );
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
    // A block whose first mark went onto a new page: a heading kept with what follows, a table
    // that would not fit its header and a row. A break inside a block (a long table running on)
    // is the block's own and is not counted; the block after a page break is.
    const first = writer.blockStartPage;
    if (recordPages && block.kind !== "pageBreak" && first !== null && first > before) {
      layout.pageStarts.add(index);
    }
    if (recordPages && block.kind === "pageBreak") layout.pageStarts.add(index + 1);
  });
}

/**
 * The layout of the document as the PDF lays it out. The Word file shows these page numbers until
 * Word works its own out; the screen and print views show them too, and the print view starts a
 * page where this layout does, so a printed copy agrees with its own contents list.
 */
export function reportLayout(document: ReportDocument): ReportLayout {
  const layout: ReportLayout = { pageOf: new Map(), pageStarts: new Set() };
  renderBlocks(
    new PdfWriter({ title: document.title, footer: document.footerText }),
    document,
    layout,
    true,
  );
  return layout;
}

/** The layout as the screen and print views take it: plain values that cross to the page. */
export interface ReportPages {
  /** The page each heading's anchor starts on. */
  pageOf: Record<string, number>;
  /** Indexes of the blocks that open a page in the PDF, the first page aside. */
  pageStarts: number[];
}

export function reportPages(document: ReportDocument): ReportPages {
  const layout = reportLayout(document);
  return {
    pageOf: Object.fromEntries(layout.pageOf),
    pageStarts: [...layout.pageStarts].sort((a, b) => a - b),
  };
}

/** The page each heading starts on when the document is laid out as the PDF lays it out. */
export function reportPageNumbers(document: ReportDocument): Map<string, number> {
  return reportLayout(document).pageOf;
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
  const layout = reportLayout(document);
  const writer = new PdfWriter({ title: document.title, footer: document.footerText });
  renderBlocks(writer, document, layout, false);
  return writer.toBytes();
}
