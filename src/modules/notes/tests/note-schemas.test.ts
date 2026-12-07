import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import {
  NOTE_REORDER_MAX,
  NOTE_TITLE_MAX,
  createNoteSchema,
  createNoteSectionSchema,
  createNoteTabSchema,
  deleteNoteSchema,
  deleteNoteTabSchema,
  moveNoteTabSchema,
  reorderNoteTabsSchema,
  ungroupNoteSectionsSchema,
  updateNoteSchema,
  updateNoteSectionSchema,
  updateNoteTabSchema,
} from "../schemas/note";

describe("note schemas", () => {
  it("tabs need a title, a page title and their RowVer", () => {
    expect(
      createNoteSectionSchema.parse({ noteId: "4", title: " Design ", pageTitle: "Page 1" }),
    ).toEqual({ noteId: 4, title: "Design", pageTitle: "Page 1" });
    expect(
      createNoteSectionSchema.safeParse({ noteId: 4, title: " ", pageTitle: "P" }).success,
    ).toBe(false);
    expect(updateNoteSectionSchema.safeParse({ sectionId: 3, title: "Design" }).success).toBe(
      false,
    );
    expect(moveNoteTabSchema.safeParse({ noteTabId: 9, rowVer: 7 }).success).toBe(false);
    expect(moveNoteTabSchema.parse({ noteTabId: "9", sectionId: "3", rowVer: "7" })).toEqual({
      noteTabId: 9,
      sectionId: 3,
      rowVer: 7,
    });
  });

  it("removing tabs names at least one", () => {
    expect(ungroupNoteSectionsSchema.safeParse({ noteId: 4, order: [] }).success).toBe(false);
    expect(
      ungroupNoteSectionsSchema.safeParse({ noteId: 4, order: [{ id: 3, rowVer: 5 }] }).success,
    ).toBe(true);
  });

  it("createNote trims the title and coerces the project id from a string", () => {
    expect(createNoteSchema.parse({ projectId: "2", title: "  Plan  " })).toEqual({
      projectId: 2,
      title: "Plan",
    });
  });

  it("createNote rejects a blank title and one over the maximum", () => {
    expect(createNoteSchema.safeParse({ projectId: "2", title: "   " }).success).toBe(false);
    expect(createNoteSchema.safeParse({ projectId: "2", title: "" }).success).toBe(false);
    const atMax = "a".repeat(NOTE_TITLE_MAX);
    expect(createNoteSchema.safeParse({ projectId: "2", title: atMax }).success).toBe(true);
    expect(createNoteSchema.safeParse({ projectId: "2", title: atMax + "a" }).success).toBe(false);
    expect(NOTE_TITLE_MAX).toBe(255);
  });

  it("createNote without a project id makes a project-less notebook", () => {
    expect(createNoteSchema.parse({ title: "Shared" })).toEqual({
      projectId: null,
      title: "Shared",
    });
    expect(createNoteSchema.parse({ projectId: null, title: "Shared" }).projectId).toBeNull();
    expect(createNoteSchema.parse({ projectId: "", title: "Shared" }).projectId).toBeNull();
  });

  it("createNote rejects a non-positive or non-numeric project id", () => {
    expect(createNoteSchema.safeParse({ projectId: "abc", title: "x" }).success).toBe(false);
    expect(createNoteSchema.safeParse({ projectId: "0", title: "x" }).success).toBe(false);
  });

  it("updateNote and deleteNote coerce ids and rowVer from FormData strings", () => {
    expect(updateNoteSchema.parse({ noteId: "4", title: " T ", rowVer: "42" })).toEqual({
      noteId: 4,
      title: "T",
      ownerName: null,
      status: null,
      targetDate: null,
      tags: [],
      rowVer: 42,
    });
    expect(deleteNoteSchema.parse({ noteId: "4", rowVer: "42" })).toEqual({
      noteId: 4,
      rowVer: 42,
    });
    expect(updateNoteSchema.safeParse({ noteId: "4", title: "T" }).success).toBe(false);
  });

  it("createNoteTab trims and requires a title", () => {
    expect(createNoteTabSchema.parse({ noteId: "4", title: " Page " })).toEqual({
      noteId: 4,
      title: "Page",
      sectionId: null,
    });
    expect(
      createNoteTabSchema.parse({ noteId: "4", title: "Page", sectionId: "3" }).sectionId,
    ).toBe(3);
    expect(createNoteTabSchema.safeParse({ noteId: "4", title: " " }).success).toBe(false);
    expect(
      createNoteTabSchema.safeParse({ noteId: "4", title: "a".repeat(NOTE_TITLE_MAX + 1) }).success,
    ).toBe(false);
  });

  it("updateNoteTab keeps the page's blocks and drops empty text", () => {
    const layout = (html: string) => ({
      fontFamily: "font-serif",
      fontSize: "17px",
      blocks: [{ type: "flow", id: "b1", image: null, html }],
      stickyNotes: [],
    });

    const empty = updateNoteTabSchema.parse({
      noteTabId: "9",
      title: "P",
      layout: layout(""),
      rowVer: "7",
    });
    expect(empty.layout.blocks[0]).toMatchObject({ type: "flow", html: "" });
    expect(empty.noteTabId).toBe(9);
    expect(empty.rowVer).toBe(7);
    expect(empty.status).toBeNull();

    const full = updateNoteTabSchema.parse({
      noteTabId: "9",
      title: "P",
      layout: layout("<p>Hello</p>"),
      status: "in-review",
      rowVer: "7",
    });
    const block = full.layout.blocks[0];
    expect(block.type === "flow" && block.html).toContain("Hello");
    expect(full.layout.fontFamily).toBe("font-serif");
    expect(full.status).toBe("in-review");
  });

  it("updateNoteTab strips scripts from a block", () => {
    const parsed = updateNoteTabSchema.parse({
      noteTabId: "9",
      title: "P",
      layout: {
        fontFamily: "font-sans",
        fontSize: "16px",
        blocks: [
          { type: "flow", id: "b1", image: null, html: "<p>ok</p><script>alert(1)</script>" },
        ],
        stickyNotes: [],
      },
      rowVer: "7",
    });
    const block = parsed.layout.blocks[0];
    expect(block.type === "flow" && block.html).not.toContain("<script");
  });

  it("deleteNoteTab coerces its numbers", () => {
    expect(deleteNoteTabSchema.parse({ noteTabId: "9", rowVer: "7" })).toEqual({
      noteTabId: 9,
      rowVer: 7,
    });
  });

  it("reorder accepts a unique order and coerces its numbers", () => {
    const parsed = reorderNoteTabsSchema.parse({
      noteId: "4",
      order: [
        { id: "9", rowVer: "7" },
        { id: "10", rowVer: "8" },
      ],
    });
    expect(parsed.noteId).toBe(4);
    expect(parsed.order).toEqual([
      { id: 9, rowVer: 7 },
      { id: 10, rowVer: 8 },
    ]);
  });

  it("reorder rejects duplicate ids", () => {
    const result = reorderNoteTabsSchema.safeParse({
      noteId: 4,
      order: [
        { id: 9, rowVer: 7 },
        { id: 9, rowVer: 8 },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("reorder rejects more entries than the maximum", () => {
    const order = Array.from({ length: NOTE_REORDER_MAX + 1 }, (_, i) => ({
      id: i + 1,
      rowVer: 1,
    }));
    expect(reorderNoteTabsSchema.safeParse({ noteId: 4, order }).success).toBe(false);
    expect(
      reorderNoteTabsSchema.safeParse({ noteId: 4, order: order.slice(0, NOTE_REORDER_MAX) })
        .success,
    ).toBe(true);
    expect(NOTE_REORDER_MAX).toBe(500);
  });
});
