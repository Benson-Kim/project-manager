import { withoutSpace } from "@/modules/cross-links/schemas/passage";
import type { NoteSectionRow, NoteTabRow } from "./schemas/note";

export interface PageGroup {
  section: NoteSectionRow | null;
  pages: NoteTabRow[];
}

/**
 * A notebook's pages by tab, in tab order and page order (ADR-0053). A notebook
 * without tabs is one group with no section, so the workspace and the print
 * page walk both shapes the same way.
 */
export function groupPages(sections: NoteSectionRow[], pages: NoteTabRow[]): PageGroup[] {
  if (sections.length === 0) return [{ section: null, pages }];
  return sections.map((section) => ({
    section,
    pages: pages.filter((page) => page.NoteSectionId === section.NoteSectionId),
  }));
}

function pageText(html: string | null) {
  return (html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/** The first page, in reading order, whose title or text holds `find` in any case. */
export function firstPageWith(groups: PageGroup[], find: string): NoteTabRow | null {
  const needle = find.trim().toLowerCase();
  if (!needle) return null;
  for (const group of groups) {
    for (const page of group.pages) {
      const haystack = `${page.Title ?? ""}\n${pageText(page.Content)}`.toLowerCase();
      if (haystack.includes(needle)) return page;
    }
  }
  return null;
}

/** Every page in reading order with its words run together, as a link's passage is matched. */
export function pagesAsWords(groups: PageGroup[]): { page: NoteTabRow; words: string }[] {
  return groups.flatMap((group) =>
    group.pages.map((page) => ({ page, words: withoutSpace(pageText(page.Content)) })),
  );
}

/** The order with the entries for ids a and b swapped; every other entry keeps its place. */
export function swapInOrder<T extends { id: number }>(order: T[], a: number, b: number): T[] {
  const next = [...order];
  const i = next.findIndex((entry) => entry.id === a);
  const j = next.findIndex((entry) => entry.id === b);
  if (i < 0 || j < 0) return next;
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** The tab a strip key moves to: arrows wrap, Home and End jump; null for any other key. */
export function stripKeyTarget(key: string, index: number, length: number): number | null {
  if (length === 0) return null;
  if (key === "ArrowRight") return (index + 1) % length;
  if (key === "ArrowLeft") return (index - 1 + length) % length;
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return null;
}

/**
 * The project a note made on a shelf belongs to: the shelf's own, so the note lands where the
 * people who may read that shelf can reach it. The switcher shows every shelf the reader may
 * open, which in the shared space means shelves from projects of their own; a note made with
 * the shared space's project on it would be refused the shelf and left ungrouped.
 *
 * A shelf the list does not hold falls back to where the reader is. The only caller that passes
 * one is the flow that makes a shelf and its first note together, and it makes the shelf in the
 * reader's own project, so the fallback names that very project.
 */
export function spaceForNoteOnShelf(
  shelves: readonly { NotebookId: number; ProjectId: number | null }[],
  notebookId: number | null,
  whereTheReaderIs: number | null,
): number | null {
  if (notebookId === null) return whereTheReaderIs;
  const shelf = shelves.find((one) => one.NotebookId === notebookId);
  return shelf ? shelf.ProjectId : whereTheReaderIs;
}
