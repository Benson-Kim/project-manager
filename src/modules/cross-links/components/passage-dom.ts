import { findPassage, passageAt, type Passage } from "../schemas/passage";

/**
 * The page side of a passage (ADR-0074 §3.6): reading the words a person selected, and finding
 * and marking them again when a link lands on their page. The page's words are read once into
 * one spaceless string with, for every character, the text node and offset it came from.
 * Stickies, menus and the shell are not the page's words, so they are left out, and so are words
 * not shown (a cell's hidden copy of its text for screen readers): a link must land on words seen.
 */
const SKIPPED =
  "script, style, noscript, nav, header, [hidden], [data-sticky-area-skip], [data-testid='sticky-board'], [data-cl-slot-key], [data-testid^='cross-link-note-'], [aria-hidden='true']";

interface PageText {
  text: string;
  nodes: Text[];
  offsets: number[];
  /** Spaceless index at which each node's characters start. */
  starts: Map<Text, number>;
}

function readPageText(root: Node): PageText {
  const nodes: Text[] = [];
  const offsets: number[] = [];
  const starts = new Map<Text, number>();
  let text = "";
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    starts.set(node, text.length);
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      if (/\s/.test(data[i]!)) continue;
      text += data[i];
      nodes.push(node);
      offsets.push(i);
    }
  }
  return { text, nodes, offsets, starts };
}

/**
 * The spaceless index of a DOM boundary point: the first of the page's characters at or after it.
 * The page's characters are in document order, so the point is found by halving.
 */
function indexAt(page: PageText, container: Node, offset: number): number {
  const start =
    container.nodeType === Node.TEXT_NODE ? page.starts.get(container as Text) : undefined;
  if (start !== undefined)
    return start + (container as Text).data.slice(0, offset).replace(/\s+/g, "").length;
  const point = container.ownerDocument!.createRange();
  point.setStart(container, offset);
  let low = 0;
  let high = page.nodes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (point.comparePoint(page.nodes[mid]!, page.offsets[mid]!) < 0) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Where the page's words are: its own area, and any dialog open over it, since a record's sheet is
 * drawn outside that area. The dialogs come first, as the words on top.
 */
function wordAreas(root: Element): Element[] {
  return [...openDialogs(root), root];
}

export function openDialogs(root: Element): Element[] {
  return Array.from(root.ownerDocument.querySelectorAll("[role='dialog']")).filter(
    (dialog) => !root.contains(dialog),
  );
}

/** The passage the person has selected on the page, or null when nothing is selected there. */
export function selectedPassage(root: Element | null): Passage | null {
  if (!root || typeof window === "undefined") return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const area = wordAreas(root).find((one) => one.contains(range.commonAncestorContainer));
  if (!area) return null;
  const shown = selection.toString();
  if (!shown.trim()) return null;
  const page = readPageText(area);
  const start = indexAt(page, range.startContainer, range.startOffset);
  const end = indexAt(page, range.endContainer, range.endOffset);
  if (end <= start) return null;
  return passageAt(page.text, start, end, shown);
}

/** What a canvas, chart or diagram draws for an anchor key, when it is on the page now. */
export function shapeFor(root: Element, anchorKey: string): Element | null {
  return root.querySelector(`[data-cl-place="${CSS.escape(anchorKey)}"]`);
}

/** Words to look for, and the row or card they are in when they belong to one. */
export interface WantedWords {
  passage: Passage;
  anchorKey?: string | null;
}

export interface FoundWords {
  range: Range;
  /** The page's own area, or the dialog over it, that the words are in. */
  area: Element;
}

/**
 * Finds passages on the page as it is now, reading each part of it only once. A passage from a
 * row or card is looked for there alone, as the same words can be in the next one too.
 */
export function wordFinder(root: Element): (wanted: WantedWords) => FoundWords | null {
  const read = new Map<Element, PageText>();
  const within = (place: Element, passage: Passage) => {
    const page = read.get(place) ?? readPageText(place);
    read.set(place, page);
    return rangeOn(page, passage);
  };
  return ({ passage, anchorKey }) => {
    if (anchorKey) {
      const places = root.querySelectorAll(`[data-cl-anchor-key="${CSS.escape(anchorKey)}"]`);
      for (const place of places) {
        const range = within(place, passage);
        if (range) return { range, area: root };
      }
      return null;
    }
    for (const area of wordAreas(root)) {
      const range = within(area, passage);
      if (range) return { range, area };
    }
    return null;
  };
}

function rangeOn(page: PageText, passage: Passage): Range | null {
  const found = findPassage(page.text, passage);
  if (!found) return null;
  const range = page.nodes[found.start]!.ownerDocument.createRange();
  range.setStart(page.nodes[found.start]!, page.offsets[found.start]!);
  range.setEnd(page.nodes[found.end - 1]!, page.offsets[found.end - 1]! + 1);
  return range;
}

export const PASSAGE_HIGHLIGHT = "cl-passage";

/**
 * Marks a found passage without touching the page's markup (an editor owns that), and brings it
 * into view. Browsers without highlights still scroll to it. Returns a function that unmarks it.
 */
export function showPassage(range: Range, reducedMotion: boolean): () => void {
  const target = range.startContainer.parentElement;
  target?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
  const registry = (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)
    ?.highlights;
  const Mark = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !Mark) return () => undefined;
  registry.set(PASSAGE_HIGHLIGHT, new Mark(range));
  return () => registry.delete(PASSAGE_HIGHLIGHT);
}
