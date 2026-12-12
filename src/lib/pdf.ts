/**
 * A small PDF writer for reports (ADR-0030), with no dependency: A4 pages, the
 * standard Helvetica and Helvetica-Bold fonts (no embedding) in WinAnsi
 * encoding, text, rules, shaded boxes, wrapped paragraphs and tables that break
 * across pages and repeat their header.
 *
 * Every string is user text, so the content is pure ASCII: characters outside
 * printable ASCII are written as octal escapes of their WinAnsi byte; ( ) and
 * \ are escaped; control characters become spaces; characters WinAnsi cannot
 * encode become "?". Nothing a person types can end a string or inject an
 * operator, and the file has no JavaScript, forms, attachments or links out of
 * it: the only links are a document's own, from a contents line to the place
 * it names, and the bookmarks panel that lists the same places.
 */

export type Align = "left" | "right";

const HELVETICA: number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD: number[] = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** WinAnsi bytes 0x80-0x9F that differ from Latin-1, with their widths (regular, bold). */
const WIN_ANSI_EXTRA: Record<string, [number, number, number]> = {
  "€": [0x80, 556, 556],
  "‚": [0x82, 222, 278],
  "„": [0x84, 333, 500],
  "…": [0x85, 1000, 1000],
  "‰": [0x89, 1000, 1000],
  "‹": [0x8b, 333, 333],
  Œ: [0x8c, 1000, 1000],
  "‘": [0x91, 222, 278],
  "’": [0x92, 222, 278],
  "“": [0x93, 333, 500],
  "”": [0x94, 333, 500],
  "•": [0x95, 350, 350],
  "–": [0x96, 556, 556],
  "—": [0x97, 1000, 1000],
  "™": [0x99, 1000, 1000],
  "›": [0x9b, 333, 333],
  œ: [0x9c, 944, 944],
};

/** The WinAnsi byte for one character, or null when it has none. */
function winAnsiByte(ch: string): number | null {
  const code = ch.codePointAt(0)!;
  if (code >= 0x20 && code <= 0x7e) return code;
  if (code >= 0xa0 && code <= 0xff) return code;
  return WIN_ANSI_EXTRA[ch]?.[0] ?? null;
}

/** Text as the characters the fonts can show: control characters to spaces, the rest to "?". */
export function toWinAnsiText(text: string): string {
  let out = "";
  for (const ch of String(text)) {
    const code = ch.codePointAt(0)!;
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) out += " ";
    else out += winAnsiByte(ch) === null ? "?" : ch;
  }
  return out;
}

function charWidth(ch: string, bold: boolean): number {
  const code = ch.codePointAt(0)!;
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  if (code >= 0x20 && code <= 0x7e) return table[code - 0x20]!;
  const extra = WIN_ANSI_EXTRA[ch];
  if (extra) return bold ? extra[2] : extra[1];
  const base = ch.normalize("NFD")[0]!;
  const baseCode = base.codePointAt(0)!;
  if (base !== ch && baseCode >= 0x20 && baseCode <= 0x7e) return table[baseCode - 0x20]!;
  return 556;
}

/** Width of a line of text in points. */
export function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of toWinAnsiText(text)) units += charWidth(ch, bold);
  return (units * size) / 1000;
}

export const MAX_PDF_PAGES = 500;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

export class PdfLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfLimitError";
  }
}

/** Text wrapped to a width: on spaces, breaking a word in O(W) only when it alone is too wide. */
export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of String(text).replace(/\r\n?/g, "\n").split("\n")) {
    const words = toWinAnsiText(paragraph).split(/ +/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (textWidth(word, size, bold) <= width || word.length <= 1) {
        line = word;
        continue;
      }
      let chunk = "";
      let chunkUnits = 0;
      for (const ch of word) {
        const w = charWidth(ch, bold);
        if (chunk.length > 0 && ((chunkUnits + w) * size) / 1000 > width) {
          lines.push(chunk);
          chunk = ch;
          chunkUnits = w;
        } else {
          chunk += ch;
          chunkUnits += w;
        }
      }
      line = chunk;
    }
    lines.push(line);
  }
  return lines;
}

/** A PDF string literal: ASCII only, ( ) \ escaped, other bytes as octal. */
export function pdfString(text: string): string {
  let out = "(";
  for (const ch of toWinAnsiText(text)) {
    const byte = winAnsiByte(ch) ?? 0x3f;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (byte >= 0x20 && byte <= 0x7e) out += ch;
    else out += `\\${byte.toString(8).padStart(3, "0")}`;
  }
  return `${out})`;
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();

export interface TableColumn {
  header: string;
  width: number;
  align?: Align;
}

/** A bookmark in the reader's side panel: a place in the document, under the one above it. */
export interface OutlineEntry {
  title: string;
  /** A name given to `mark` (or to `heading`), that the bookmark opens at. */
  dest: string;
  /** 1 sits at the top of the panel; 2 and 3 fold under the entry before them. */
  level: number;
}

interface OutlineNode extends OutlineEntry {
  children: OutlineNode[];
}

export interface PdfOptions {
  title: string;
  landscape?: boolean;
  margin?: number;
  /** Printed at the foot of every page, before "n / total". */
  footer?: string;
}

export class PdfWriter {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  private pages: string[][] = [];
  private current: string[] = [];
  /** Named places in the document: a page index and the height a link opens it at. */
  private readonly places = new Map<string, { page: number; y: number }>();
  /** Areas on a page that open a named place. */
  private readonly links: { page: number; rect: [number, number, number, number]; dest: string }[] =
    [];
  private outline: OutlineEntry[] = [];
  /** The page the first mark since `beginBlock` went onto, counting from one. */
  private firstDrawn: number | null = null;
  /** The baseline cursor, from the bottom of the page. */
  y = 0;

  constructor(private readonly options: PdfOptions) {
    const [w, h] = [595.28, 841.89];
    this.width = options.landscape ? h : w;
    this.height = options.landscape ? w : h;
    this.margin = options.margin ?? 36;
    this.newPage();
  }

  get contentWidth(): number {
    return this.width - 2 * this.margin;
  }

  /** Which page the cursor is on, counting from one. A contents list is built from these. */
  get pageNumber(): number {
    return this.pages.length;
  }

  newPage(): void {
    if (this.pages.length >= MAX_PDF_PAGES) {
      throw new PdfLimitError(`PDF exceeds ${MAX_PDF_PAGES} pages`);
    }
    this.current = [];
    this.pages.push(this.current);
    this.y = this.height - this.margin;
  }

  /** Starts a new page unless `height` points still fit above the bottom margin (and footer). */
  ensure(height: number): void {
    if (this.y - height < this.margin + 14) this.newPage();
  }

  /** Starts watching for the first mark a block makes, so its caller can ask where it began. */
  beginBlock(): void {
    this.firstDrawn = null;
  }

  /** The page the block's first mark went onto, or null when it drew nothing. */
  get blockStartPage(): number | null {
    return this.firstDrawn;
  }

  /** Names the spot at height `y` on this page (the cursor by default), for links to open. */
  mark(name: string, y = this.y): void {
    this.places.set(name, { page: this.pages.length - 1, y });
  }

  /** Makes a box on this page, from (x, y) up and across, a link to a named spot. */
  link(name: string, x: number, y: number, w: number, h: number): void {
    this.links.push({ page: this.pages.length - 1, rect: [x, y, x + w, y + h], dest: name });
  }

  /** The bookmarks the reader's side panel lists, in document order. */
  setOutline(entries: readonly OutlineEntry[]): void {
    this.outline = [...entries];
  }

  text(text: string, x: number, y: number, size: number, bold = false): void {
    this.firstDrawn ??= this.pages.length;
    this.current.push(
      `BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(y)} Td ${pdfString(text)} Tj ET`,
    );
  }

  rule(x1: number, y1: number, x2: number, y2: number, width = 0.5, grey = 0.75): void {
    this.firstDrawn ??= this.pages.length;
    this.current.push(
      `${num(grey)} G ${num(width)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S 0 G`,
    );
  }

  box(x: number, y: number, w: number, h: number, grey = 0.93): void {
    this.firstDrawn ??= this.pages.length;
    this.current.push(`${num(grey)} g ${num(x)} ${num(y)} ${num(w)} ${num(h)} re f 0 g`);
  }

  /** A wrapped paragraph at the cursor, moving it down. */
  paragraph(text: string, size = 10, bold = false, gapAfter = 4): void {
    const leading = size * 1.3;
    for (const line of wrapText(text, this.contentWidth, size, bold)) {
      this.ensure(leading);
      this.y -= leading;
      this.text(line, this.margin, this.y, size, bold);
    }
    this.y -= gapAfter;
  }

  /**
   * A section heading at the cursor, with the space above it a heading needs and a rule under
   * the first level. It keeps itself with what follows, so a heading never ends a page alone.
   */
  heading(text: string, level: 1 | 2 | 3 = 1, gapAfter = 6, anchor?: string): void {
    const size = level === 1 ? 14 : level === 2 ? 11.5 : 10;
    this.ensure(size * 1.3 + 18);
    if (anchor) this.mark(anchor);
    this.y -= level === 1 ? 14 : 10;
    this.y -= size * 1.3;
    this.text(text, this.margin, this.y, size, true);
    if (level === 1) {
      this.y -= 4;
      this.rule(this.margin, this.y, this.width - this.margin, this.y);
    }
    this.y -= gapAfter;
  }

  /** A label and its value on one line, the shape a cover block's metadata takes. */
  field(label: string, value: string, size = 9.5): void {
    const labelWidth = 130;
    const leading = size * 1.35;
    const lines = wrapText(value === "" ? "—" : value, this.contentWidth - labelWidth, size);
    this.ensure(leading * lines.length);
    lines.forEach((line, index) => {
      this.y -= leading;
      if (index === 0) this.text(label, this.margin, this.y, size, true);
      this.text(line, this.margin + labelWidth, this.y, size);
    });
    this.y -= 2;
  }

  /** A table at the cursor: wrapped cells, a shaded header repeated on each page. */
  table(columns: TableColumn[], rows: string[][], size = 8, strongRows: number[] = []): void {
    const pad = 3;
    const leading = size * 1.25;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const scale = total > this.contentWidth ? this.contentWidth / total : 1;
    const widths = columns.map((c) => c.width * scale);
    const strong = new Set(strongRows);

    const layout = (cells: string[], bold: boolean) =>
      cells.map((cell, i) => wrapText(cell ?? "", Math.max(widths[i]! - 2 * pad, 4), size, bold));
    const heightOf = (wrapped: string[][]) =>
      Math.max(1, ...wrapped.map((l) => l.length)) * leading + 2 * pad;

    const draw = (wrapped: string[][], bold: boolean, shade: boolean) => {
      const h = heightOf(wrapped);
      const top = this.y;
      if (shade)
        this.box(
          this.margin,
          top - h,
          widths.reduce((a, b) => a + b, 0),
          h,
        );
      let x = this.margin;
      wrapped.forEach((lines, i) => {
        const w = widths[i]!;
        lines.forEach((line, j) => {
          const baseline = top - pad - (j + 1) * leading + size * 0.25;
          const tx =
            columns[i]!.align === "right" ? x + w - pad - textWidth(line, size, bold) : x + pad;
          this.text(line, tx, baseline, size, bold);
        });
        x += w;
      });
      this.y = top - h;
      this.rule(this.margin, this.y, this.margin + widths.reduce((a, b) => a + b, 0), this.y);
    };

    const header = layout(
      columns.map((c) => c.header),
      true,
    );
    const bottom = this.margin + 14;
    const linesOf = (wrapped: string[][]) => Math.max(1, ...wrapped.map((l) => l.length));
    const roomFor = () => Math.floor((this.y - bottom - 2 * pad) / leading);
    const freshRoom = Math.floor(
      (this.height - this.margin - heightOf(header) - bottom - 2 * pad) / leading,
    );
    const breakPage = () => {
      this.newPage();
      draw(header, true, true);
    };

    this.ensure(heightOf(header) + leading + 2 * pad);
    draw(header, true, true);
    rows.forEach((row, index) => {
      const bold = strong.has(index);
      let rest = layout(row, bold);
      if (linesOf(rest) > roomFor() && (linesOf(rest) <= freshRoom || roomFor() < 1)) breakPage();
      // A row taller than a whole page runs on over the next ones, a page of lines at a time,
      // instead of being drawn past the bottom edge.
      while (linesOf(rest) > roomFor()) {
        const room = Math.max(1, roomFor());
        draw(
          rest.map((lines) => lines.slice(0, room)),
          bold,
          false,
        );
        rest = rest.map((lines) => lines.slice(room));
        breakPage();
      }
      draw(rest, bold, false);
    });
    this.y -= 8;
  }

  /** The finished file. */
  toBytes(): Uint8Array {
    const objects: string[] = [];
    const add = (body: string) => objects.push(body) - 1 + 1;
    const pageCount = this.pages.length;
    const pageRef = (index: number) => `${6 + index * 2} 0 R`;
    const destOf = (name: string) => {
      const place = this.places.get(name);
      return place ? `[${pageRef(place.page)} /XYZ 0 ${num(place.y)} 0]` : null;
    };
    // 1 catalog, 2 pages, 3-4 fonts, 5 info; then a page and its content per page; then the
    // bookmarks, when there are any.
    const outline = buildOutline(this.outline.filter((entry) => this.places.has(entry.dest)));
    const outlineRoot = 6 + pageCount * 2;
    add(
      outline.length > 0
        ? `<< /Type /Catalog /Pages 2 0 R /Outlines ${outlineRoot} 0 R /PageMode /UseOutlines >>`
        : "<< /Type /Catalog /Pages 2 0 R >>",
    );
    const kids = Array.from({ length: pageCount }, (_, i) => `${6 + i * 2} 0 R`).join(" ");
    add(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    add(`<< /Title ${pdfString(this.options.title)} /Producer (Modulus) >>`);
    this.pages.forEach((ops, i) => {
      const footer = `${this.options.footer ? `${this.options.footer}  ·  ` : ""}${i + 1} / ${pageCount}`;
      const footOps = `BT /F1 7 Tf ${num(this.margin)} ${num(this.margin - 14)} Td ${pdfString(footer)} Tj ET`;
      const stream = [...ops, footOps].join("\n");
      const annots = this.links
        .filter((link) => link.page === i && destOf(link.dest) !== null)
        .map(
          (link) =>
            `<< /Type /Annot /Subtype /Link /Rect [${link.rect.map(num).join(" ")}] ` +
            `/Border [0 0 0] /Dest ${destOf(link.dest)} >>`,
        );
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R` +
          `${annots.length > 0 ? ` /Annots [${annots.join(" ")}]` : ""} >>`,
      );
      add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });

    if (outline.length > 0) {
      // Every node takes the next object number, depth first, after the root.
      const ids = new Map<OutlineNode, number>();
      let next = outlineRoot + 1;
      const number = (nodes: OutlineNode[]) =>
        nodes.forEach((node) => {
          ids.set(node, next++);
          number(node.children);
        });
      number(outline);
      const countOf = (nodes: OutlineNode[]): number =>
        nodes.reduce((sum, node) => sum + 1 + countOf(node.children), 0);
      add(
        `<< /Type /Outlines /First ${ids.get(outline[0]!)} 0 R ` +
          `/Last ${ids.get(outline[outline.length - 1]!)} 0 R /Count ${countOf(outline)} >>`,
      );
      const write = (nodes: OutlineNode[], parent: number) =>
        nodes.forEach((node, i) => {
          const kids = node.children;
          add(
            `<< /Title ${pdfString(node.title)} /Parent ${parent} 0 R /Dest ${destOf(node.dest)}` +
              (i > 0 ? ` /Prev ${ids.get(nodes[i - 1]!)} 0 R` : "") +
              (i < nodes.length - 1 ? ` /Next ${ids.get(nodes[i + 1]!)} 0 R` : "") +
              (kids.length > 0
                ? ` /First ${ids.get(kids[0]!)} 0 R /Last ${ids.get(kids[kids.length - 1]!)} 0 R` +
                  ` /Count ${countOf(kids)}`
                : "") +
              " >>",
          );
          write(kids, ids.get(node)!);
        });
      write(outline, outlineRoot);
    }

    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new TextEncoder().encode(out);
    if (bytes.byteLength > MAX_PDF_BYTES) {
      throw new PdfLimitError(`PDF exceeds ${MAX_PDF_BYTES} bytes`);
    }
    return bytes;
  }
}

/** The flat bookmark list as a tree: each entry under the nearest one above it of a higher rank. */
function buildOutline(entries: readonly OutlineEntry[]): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const open: OutlineNode[] = [];
  for (const entry of entries) {
    const node: OutlineNode = { ...entry, children: [] };
    while (open.length > 0 && open[open.length - 1]!.level >= node.level) open.pop();
    (open.length > 0 ? open[open.length - 1]!.children : roots).push(node);
    open.push(node);
  }
  return roots;
}
