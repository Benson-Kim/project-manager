/**
 * Reading back what someone typed onto a surface they write straight into. Pressing Enter there
 * leaves the browser's own markup behind — a line break, or each line wrapped in its own block —
 * and the plain text of the element drops all of it, so a note of several lines would be filed
 * away as one run-together line. The lines matter: a sticky note's folder paths and addresses are
 * recognised a line at a time.
 */

/** As much of a written-on node as reading its lines back needs. A real element is one of these. */
export interface WrittenNode {
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: ArrayLike<WrittenNode>;
}

/** The elements a browser starts a fresh line with when Enter is pressed. */
const LINES = new Set([
  "ADDRESS",
  "ARTICLE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TR",
  "UL",
]);

/**
 * The words on a written-on surface, with every line the writer made kept as a newline. A lone
 * break at the end of a line's block is the browser's own marker for "there is room to type
 * here", not a line of its own, so it is left out.
 */
export function readWrittenText(root: WrittenNode): string {
  const out: string[] = [];
  readInto(root, out);
  return out.join("");
}

function readInto(node: WrittenNode, out: string[]): void {
  const children = Array.from(node.childNodes);
  const parentStartsLines = LINES.has(node.nodeName.toUpperCase());
  children.forEach((child, index) => {
    const name = child.nodeName.toUpperCase();
    if (name === "#TEXT") {
      if (child.nodeValue) out.push(child.nodeValue);
      return;
    }
    if (name === "BR") {
      if (parentStartsLines && index === children.length - 1) return;
      out.push("\n");
      return;
    }
    if (LINES.has(name)) {
      if (out.length > 0) out.push("\n");
      readInto(child, out);
      return;
    }
    readInto(child, out);
  });
}
