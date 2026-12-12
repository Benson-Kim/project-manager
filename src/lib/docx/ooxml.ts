import { escapeXml } from "./xml";

/**
 * The WordprocessingML a governance report is built from: paragraphs, headings, tables and page
 * breaks. Nothing here knows what a report is — `src/modules/governance/exports/docx-report.ts`
 * composes these into the seven documents and the project initiation documentation.
 *
 * Measurements are in twentieths of a point (`w:sz`, half-points for text) and in DXA for widths,
 * which is what the format uses: an A4 page is 11906 x 16838 DXA, and the usable width between
 * one-inch margins is 9026.
 */

/** The width between the page margins, in DXA. Table column widths add up to this. */
export const CONTENT_WIDTH = 9026;

/** A run of text with the few marks a report needs. */
export interface RunOptions {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** Half-points, so 20 is 10pt. */
  size?: number;
  /** An RRGGBB value without the hash. */
  color?: string;
}

function runProps(options: RunOptions): string {
  const parts: string[] = [];
  if (options.bold) parts.push("<w:b/>");
  if (options.italic) parts.push("<w:i/>");
  if (options.underline) parts.push('<w:u w:val="single"/>');
  if (options.color) parts.push(`<w:color w:val="${escapeXml(options.color)}"/>`);
  if (options.size) parts.push(`<w:sz w:val="${options.size}"/><w:szCs w:val="${options.size}"/>`);
  return parts.length > 0 ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

/**
 * One run. A line break in the text becomes a `<w:br/>`, so a multi-line answer an author typed
 * keeps its shape instead of running together.
 */
export function run(text: string, options: RunOptions = {}): string {
  const lines = String(text).split(/\r\n|\r|\n/);
  const body = lines
    .map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
    .join("<w:br/>");
  return `<w:r>${runProps(options)}${body}</w:r>`;
}

export interface ParagraphOptions extends RunOptions {
  /** A style id from `styles.xml`: Title, Heading1, Heading2, Heading3 or Caption. */
  style?: string;
  /** Keep this paragraph with the one after it, so a heading never ends a page alone. */
  keepNext?: boolean;
  /** Space after the paragraph, in twentieths of a point. */
  spaceAfter?: number;
  /** Left indent in DXA, which is how a contents line shows the depth it sits at. */
  indent?: number;
}

function paragraphProps(options: ParagraphOptions): string {
  const parts: string[] = [];
  if (options.style) parts.push(`<w:pStyle w:val="${escapeXml(options.style)}"/>`);
  if (options.keepNext) parts.push("<w:keepNext/>");
  if (options.spaceAfter !== undefined) {
    parts.push(`<w:spacing w:after="${options.spaceAfter}"/>`);
  }
  if (options.indent !== undefined) parts.push(`<w:ind w:left="${options.indent}"/>`);
  const marks = runProps(options);
  if (marks) parts.push(marks);
  return parts.length > 0 ? `<w:pPr>${parts.join("")}</w:pPr>` : "";
}

/** One paragraph of text. An empty string gives an empty paragraph, which is a blank line. */
export function paragraph(text: string, options: ParagraphOptions = {}): string {
  const body = text === "" ? "" : run(text, options);
  return `<w:p>${paragraphProps(options)}${body}</w:p>`;
}

/** A document title, the line the cover block opens with. */
export function title(text: string): string {
  return paragraph(text, { style: "Title", keepNext: true });
}

/** Where a contents line points: the name of the mark, and the id the pair of marks share. */
export interface AnchorMark {
  name: string;
  id: number;
}

/**
 * A numbered or plain heading at one of the three levels the reports use. Given an anchor it is
 * wrapped in the pair of marks a contents line jumps to, so the list at the front of a long
 * document works as a reader expects rather than printing names they have to hunt for.
 */
export function heading(text: string, level: 1 | 2 | 3 = 1, anchor?: AnchorMark): string {
  const body = paragraph(text, { style: `Heading${level}`, keepNext: true });
  if (!anchor) return body;
  const name = escapeXml(anchor.name);
  return (
    `<w:bookmarkStart w:id="${anchor.id}" w:name="${name}"/>` +
    body +
    `<w:bookmarkEnd w:id="${anchor.id}"/>`
  );
}

/** The room a contents line leaves at its right for the leader's end and the page number. */
const CONTENTS_NUMBER_ROOM = 540;

/**
 * One line of a printed contents list: the section's name as a link, dot leaders across the page,
 * and the page the section starts on as a PAGEREF field to the heading's bookmark. Word works the
 * number out itself, and again whenever the document changes (a section pushed onto the next page
 * renumbers everything after it); `page` is only the number shown until it first does, taken from
 * the same layout the PDF uses.
 */
export function contentsLine(
  text: string,
  anchor: string,
  page: number | null,
  options: { indent?: number; bold?: boolean } = {},
): string {
  const name = escapeXml(anchor);
  // The right indent keeps a long entry's wrapped lines clear of the page numbers; the tab stop
  // past it still carries the leader and the number out to the margin, as Word's own list does.
  const props =
    `<w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${CONTENT_WIDTH}"/></w:tabs>` +
    `<w:spacing w:before="${options.bold ? 120 : 0}" w:after="60"/>` +
    `<w:ind w:left="${options.indent ?? 0}" w:right="${CONTENTS_NUMBER_ROOM}"/></w:pPr>`;
  const link = `<w:hyperlink w:anchor="${name}">${run(text, { color: "1F3864", bold: options.bold })}</w:hyperlink>`;
  const field =
    `<w:r><w:tab/></w:r>` +
    `<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>` +
    `<w:r><w:instrText xml:space="preserve"> PAGEREF ${name} \\h </w:instrText></w:r>` +
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r>` +
    run(page === null ? "" : String(page)) +
    `<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  return `<w:p>${props}${link}${field}</w:p>`;
}

/** A bulleted line. The list style is defined in `numbering` inside `styles.xml`. */
export function bullet(text: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${run(text)}</w:p>`;
}

/** A page break, so each report's body starts after its cover block. */
export function pageBreak(): string {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

export interface TableOptions {
  /** Column widths in DXA. They should add up to `CONTENT_WIDTH`. */
  widths: readonly number[];
  /** The header row, repeated at the top of every page the table runs onto. */
  head?: readonly string[];
  /** A caption paragraph placed above the table. */
  caption?: string;
}

function cell(text: string, width: number, options: RunOptions = {}): string {
  const body = paragraph(text, { ...options, spaceAfter: 40 });
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${body}</w:tc>`;
}

function row(cells: string, header: boolean): string {
  const props = header ? "<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>" : "";
  return `<w:tr>${props}${cells}</w:tr>`;
}

/**
 * A table with an explicit column grid. The header row repeats on every page (`w:tblHeader`), so
 * a register that runs over a page break still says what its columns are.
 */
export function table(rows: readonly (readonly string[])[], options: TableOptions): string {
  const widths = options.widths;
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  const borders =
    "<w:tblBorders>" +
    ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`)
      .join("") +
    "</w:tblBorders>";
  const props =
    `<w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${CONTENT_WIDTH}" w:type="dxa"/>` +
    `${borders}<w:tblLayout w:type="fixed"/></w:tblPr>`;

  const body: string[] = [];
  if (options.head) {
    const cells = options.head
      .map((text, index) => cell(text, widths[index] ?? widths[widths.length - 1]!, { bold: true }))
      .join("");
    body.push(row(cells, true));
  }
  for (const line of rows) {
    const cells = line
      .map((text, index) => cell(text, widths[index] ?? widths[widths.length - 1]!))
      .join("");
    body.push(row(cells, false));
  }

  const caption = options.caption ? paragraph(options.caption, { style: "Caption" }) : "";
  // A paragraph after a table keeps Word from running the next table into it.
  return `${caption}<w:tbl>${props}<w:tblGrid>${grid}</w:tblGrid>${body.join("")}</w:tbl>${paragraph("")}`;
}

/** A two-column label/value table, the shape every cover block's metadata uses. */
export function definitionTable(
  entries: readonly (readonly [string, string])[],
  caption?: string,
): string {
  const labelWidth = 2800;
  const rows = entries.map(([label, value]) => [label, value] as const);
  const grid = [labelWidth, CONTENT_WIDTH - labelWidth];
  const borders =
    "<w:tblBorders>" +
    ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`)
      .join("") +
    "</w:tblBorders>";
  const props =
    `<w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${CONTENT_WIDTH}" w:type="dxa"/>` +
    `${borders}<w:tblLayout w:type="fixed"/></w:tblPr>`;
  const gridXml = grid.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  const body = rows
    .map(([label, value]) =>
      row(cell(label, grid[0]!, { bold: true }) + cell(value, grid[1]!), false),
    )
    .join("");
  const captionXml = caption ? paragraph(caption, { style: "Caption" }) : "";
  return `${captionXml}<w:tbl>${props}<w:tblGrid>${gridXml}</w:tblGrid>${body}</w:tbl>${paragraph("")}`;
}
