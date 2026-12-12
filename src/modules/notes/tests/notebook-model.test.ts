import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  firstPageWith,
  groupPages,
  spaceForNoteOnShelf,
  stripKeyTarget,
  swapInOrder,
} from "../notebook-model";
import type { NoteSectionRow, NoteTabRow } from "../schemas/note";

function section(id: number, sortOrder: number): NoteSectionRow {
  return {
    NoteSectionId: id,
    NoteId: 4,
    Title: `Tab ${id}`,
    PageNumberStyle: null,
    SortOrder: sortOrder,
    RowVer: id,
  };
}

function page(id: number, sectionId: number | null): NoteTabRow {
  return {
    NoteTabId: id,
    NoteId: 4,
    NoteSectionId: sectionId,
    ProjectId: 2,
    Title: `Page ${id}`,
    Content: null,
    LayoutJson: null,
    StatusKey: null,
    SortOrder: id,
    CreatedAtUtc: new Date("2026-01-01T00:00:00Z"),
    UpdatedAtUtc: null,
    RowVer: id,
  };
}

describe("notebook model", () => {
  it("keeps a notebook without tabs as one group of every page", () => {
    const pages = [page(1, null), page(2, null)];
    expect(groupPages([], pages)).toEqual([{ section: null, pages }]);
    expect(groupPages([], [])).toEqual([{ section: null, pages: [] }]);
  });

  it("groups pages under their tabs, in tab order and page order", () => {
    const a = section(10, 1);
    const b = section(20, 2);
    const groups = groupPages([b, a], [page(1, 10), page(2, 20), page(3, 10)]);
    expect(groups.map((g) => g.section?.NoteSectionId)).toEqual([20, 10]);
    expect(groups.map((g) => g.pages.map((p) => p.NoteTabId))).toEqual([[2], [1, 3]]);
  });

  it("swaps two entries of an order and leaves the rest in place", () => {
    const order = [
      { id: 1, rowVer: 11 },
      { id: 2, rowVer: 12 },
      { id: 3, rowVer: 13 },
    ];
    expect(swapInOrder(order, 1, 3).map((e) => e.id)).toEqual([3, 2, 1]);
    expect(order.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(swapInOrder(order, 1, 9)).toEqual(order);
    expect(swapInOrder(order, 1, 9)).not.toBe(order);
  });

  it("moves through a tab strip with wrapping arrows, Home and End", () => {
    expect(stripKeyTarget("ArrowRight", 2, 3)).toBe(0);
    expect(stripKeyTarget("ArrowRight", 0, 3)).toBe(1);
    expect(stripKeyTarget("ArrowLeft", 0, 3)).toBe(2);
    expect(stripKeyTarget("Home", 2, 3)).toBe(0);
    expect(stripKeyTarget("End", 0, 3)).toBe(2);
    expect(stripKeyTarget("Enter", 1, 3)).toBeNull();
    expect(stripKeyTarget("ArrowRight", 0, 0)).toBeNull();
  });
});

describe("firstPageWith", () => {
  const groups = groupPages(
    [section(20, 1), section(10, 2)],
    [
      { ...page(1, 10), Content: "<p>Budget risk</p>" },
      { ...page(2, 20), Content: "<p>Fish &amp; chips</p>" },
      { ...page(3, 20), Title: "Risk log", Content: "<p>Nothing</p>" },
    ],
  );

  it("takes the first page in reading order, by title or text, in any case", () => {
    expect(firstPageWith(groups, " RISK ")?.NoteTabId).toBe(3);
    expect(firstPageWith(groups, "budget")?.NoteTabId).toBe(1);
  });

  it("reads the text, not the markup", () => {
    expect(firstPageWith(groups, "fish & chips")?.NoteTabId).toBe(2);
    expect(firstPageWith(groups, "<p>")).toBeNull();
  });

  it("finds nothing for blank or missing text", () => {
    expect(firstPageWith(groups, "  ")).toBeNull();
    expect(firstPageWith(groups, "absent")).toBeNull();
  });
});

describe("the project a note made on a shelf belongs to", () => {
  const shelves = [
    { NotebookId: 1, ProjectId: 7 },
    { NotebookId: 2, ProjectId: null },
  ];

  it("takes the shelf's own project, not the space the reader is in", () => {
    // From the shared space the switcher shows shelves from projects of their own. A note made
    // without a project could not be put on one of those, and was left on no shelf at all.
    expect(spaceForNoteOnShelf(shelves, 1, null)).toBe(7);
    expect(spaceForNoteOnShelf(shelves, 1, 9)).toBe(7);
  });

  it("keeps a note made on a shelf of the shared space out of any project", () => {
    expect(spaceForNoteOnShelf(shelves, 2, 9)).toBeNull();
  });

  it("stays where the reader is when no shelf was asked for, or the shelf is too new to list", () => {
    expect(spaceForNoteOnShelf(shelves, null, 9)).toBe(9);
    expect(spaceForNoteOnShelf(shelves, 99, 9)).toBe(9);
  });
});

describe("the notebook workspace", () => {
  const source = readFileSync("src/modules/notes/components/notebook/workspace.tsx", "utf8");

  it("makes a new note in the shelf's project", () => {
    expect(source).toContain("spaceForNoteOnShelf(notebooks, notebookId, note.ProjectId)");
  });

  it("writes a template onto the new page it is laid on, not onto the page being left", () => {
    // The page being left is read back the moment the new one arrives, so a layout laid over it
    // was lost: the page kept the template's title and none of its words.
    const start = source.indexOf('if (mode === "new-page") {');
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf("if (filled.title) setTitle(filled.title);", start);
    expect(end).toBeGreaterThan(start);
    const newPage = source.slice(start, end);
    expect(newPage).toContain("createNoteTabAction");
    expect(newPage).toContain("updateNoteTabAction");
    expect(newPage).toContain("rowVer: created.data.RowVer");
    expect(newPage).not.toContain("changeLayout");
  });
});
