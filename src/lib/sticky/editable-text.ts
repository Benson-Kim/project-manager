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
 * The words on a written-on surface, with every line the writer made kept as a newline.
 *
 * A line ends where a break is typed and where a block of markup begins or ends; those endings
 * are counted, not written down, until there are words to put after them. One block nested
 * inside another ends the same line twice, and a break followed by a block does too, so the
 * count is only ever raised to one by a block, never added to — two blank lines on the screen
 * come from two breaks, and nothing else. Endings with no words after them are the room a
 * browser leaves to go on typing in, and are dropped.
 */
export function readWrittenText(root: WrittenNode): string {
  const reading: Reading = { words: "", endings: 0 };
  readInto(root, reading);
  return reading.words;
}

/** The words read so far, and the line endings counted since the last of them. */
interface Reading {
  words: string;
  endings: number;
}

function readInto(node: WrittenNode, reading: Reading): void {
  for (const child of Array.from(node.childNodes)) {
    const name = child.nodeName.toUpperCase();
    if (name === "#TEXT") {
      if (child.nodeValue) write(reading, child.nodeValue);
      continue;
    }
    if (name === "BR") {
      reading.endings += 1;
      continue;
    }
    if (LINES.has(name)) {
      reading.endings = Math.max(reading.endings, 1);
      readInto(child, reading);
      reading.endings = Math.max(reading.endings, 1);
      continue;
    }
    readInto(child, reading);
  }
}

/** Words land after the endings counted for them; endings before the first word are no line. */
function write(reading: Reading, words: string): void {
  if (reading.words !== "") reading.words += "\n".repeat(reading.endings);
  reading.endings = 0;
  reading.words += words;
}
