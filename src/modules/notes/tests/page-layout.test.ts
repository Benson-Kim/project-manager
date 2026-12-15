import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import {
  PAGE_BLOCKS_MAX,
  PAGE_IMAGE_SRC_MAX,
  PAGE_SHEET_WIDTH,
  PAGE_STICKY_MAX,
  emptyPageLayout,
  layoutToHtml,
  newBlockId,
  pageImageSchema,
  pageLayoutSchema,
  parsePageLayout,
} from "../schemas/page-layout";

/**
 * The page layout document (ADR-0084): what a stored page may hold, what it falls back to when
 * the stored JSON cannot be read, and the HTML the rest of the app keeps reading.
 */

const image = {
  id: "img-1",
  title: "Atrium",
  src: "/api/files/7?owner=note",
  accent: "#6366F1",
  caption: "Atrium",
  align: "center",
  widthPct: 100,
  wrapMargin: 24,
  shadow: "soft",
  shape: "rounded",
  frame: "clean",
  zoom: 1,
  panX: 50,
  panY: 50,
  filters: { exposure: 100, clarity: 100, warmth: 0, saturation: 100, preset: "original" },
};

const flow = (id: string, html: string) => ({ type: "flow", id, image: null, html });

describe("page layout", () => {
  it("keeps the blocks and sticky notes a page was saved with", () => {
    const parsed = pageLayoutSchema.parse({
      fontFamily: "font-serif",
      fontSize: "17px",
      blocks: [
        flow("b1", "<p>One</p>"),
        { type: "bento", id: "b2", images: [image, image], ratios: [40, 60], gap: 14, height: 250 },
      ],
      stickyNotes: [{ id: "s1", colour: "mint", x: 100, y: 200, text: "Ask Amina" }],
    });
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.stickyNotes[0]!.text).toBe("Ask Amina");
    expect(parsed.stickyNotes[0]!.hidden).toBeUndefined();
    expect(parsed.fontFamily).toBe("font-serif");
  });

  it("keeps a note folded away, and reads a bad flag as not folded", () => {
    const note = { id: "s1", colour: "mint", x: 100, y: 200, text: "Ask Amina" };
    const parsed = pageLayoutSchema.parse({
      ...emptyPageLayout(),
      stickyNotes: [
        { ...note, hidden: true },
        { ...note, id: "s2", hidden: "yes" },
      ],
    });
    expect(parsed.stickyNotes[0]!.hidden).toBe(true);
    expect(parsed.stickyNotes[1]!.hidden).toBeUndefined();
  });

  it("pulls a value that is out of range back to a sensible one", () => {
    const parsed = pageLayoutSchema.parse({
      fontFamily: "comic",
      fontSize: "90px",
      blocks: [
        { ...flow("b1", "<p>One</p>"), image: { ...image, widthPct: 900, align: "sideways" } },
      ],
      stickyNotes: [
        { id: "s1", colour: "neon", x: -40, y: 10, text: "" },
        { id: "s2", colour: "amber", x: 20, y: 10, text: "" },
      ],
    });
    expect(parsed.fontFamily).toBe("font-sans");
    expect(parsed.fontSize).toBe("15px");
    const block = parsed.blocks[0]!;
    expect(block.type === "flow" && block.image?.widthPct).toBe(100);
    expect(block.type === "flow" && block.image?.align).toBe("center");
    expect(parsed.stickyNotes[0]!.colour).toBe("yellow");
    expect(parsed.stickyNotes[0]!.x).toBe(8);
    // A note written before the palette was shared keeps the paper it was given.
    expect(parsed.stickyNotes[1]!.colour).toBe("yellow");
  });

  it("sanitises the text of every block", () => {
    const parsed = pageLayoutSchema.parse({
      fontFamily: "font-sans",
      fontSize: "16px",
      blocks: [flow("b1", "<p>ok</p><script>alert(1)</script>")],
      stickyNotes: [],
    });
    const block = parsed.blocks[0]!;
    expect(block.type === "flow" && block.html).toContain("ok");
    expect(block.type === "flow" && block.html).not.toContain("<script");
  });

  it("refuses a page with more blocks, notes or picture address than it may hold", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => flow(`b${i}`, "<p>x</p>"));
    expect(
      pageLayoutSchema.safeParse({
        fontFamily: "font-sans",
        fontSize: "16px",
        blocks: many(PAGE_BLOCKS_MAX + 1),
        stickyNotes: [],
      }).success,
    ).toBe(false);

    expect(
      pageLayoutSchema.safeParse({
        fontFamily: "font-sans",
        fontSize: "16px",
        blocks: [],
        stickyNotes: Array.from({ length: PAGE_STICKY_MAX + 1 }, (_, i) => ({
          id: `s${i}`,
          colour: "amber",
          x: 10,
          y: 10,
          text: "",
        })),
      }).success,
    ).toBe(false);

    // Pictures live at an address; their bytes never travel inside the layout.
    expect(
      pageImageSchema.safeParse({ ...image, src: "a".repeat(PAGE_IMAGE_SRC_MAX + 1) }).success,
    ).toBe(false);
  });

  it("holds the picture before markup to the same addresses as the picture", () => {
    // Taking the marks off puts it back as the picture, so it may be nothing else.
    for (const originalSrc of [
      "javascript:alert(1)",
      "data:text/html,<p>x</p>",
      "/api/files/7?owner=project",
    ]) {
      expect(pageImageSchema.safeParse({ ...image, originalSrc }).success).toBe(false);
    }
    expect(
      pageImageSchema.parse({ ...image, originalSrc: "/api/files/8?owner=note" }).originalSrc,
    ).toBe("/api/files/8?owner=note");
    expect(pageImageSchema.parse({ ...image, originalSrc: null }).originalSrc).toBeNull();
    expect(pageImageSchema.parse(image).originalSrc).toBeNull();
  });

  it("keeps a sticky note on the sheet, which is the same width on every screen", () => {
    const parsed = pageLayoutSchema.parse({
      fontFamily: "font-sans",
      fontSize: "16px",
      blocks: [],
      stickyNotes: [{ id: "s1", colour: "amber", x: PAGE_SHEET_WIDTH + 400, y: 10, text: "" }],
    });
    expect(parsed.stickyNotes[0]!.x).toBe(8);
  });
});

describe("reading a stored page", () => {
  it("reads the stored document when it can", () => {
    const stored = JSON.stringify(emptyPageLayout("<p>Saved</p>"));
    const layout = parsePageLayout(stored, "<p>Old</p>");
    const block = layout.blocks[0]!;
    expect(block.type === "flow" && block.html).toContain("Saved");
  });

  it("falls back to the page's own HTML when the document cannot be read", () => {
    for (const broken of ["{ not json", JSON.stringify({ blocks: "nope" }), null]) {
      const layout = parsePageLayout(broken, "<p>From the page</p>");
      expect(layout.blocks).toHaveLength(1);
      const block = layout.blocks[0]!;
      expect(block.type === "flow" && block.html).toBe("<p>From the page</p>");
    }
  });

  it("gives an empty page one block to type into", () => {
    const layout = parsePageLayout(null, null);
    expect(layout.blocks).toHaveLength(1);
    const block = layout.blocks[0]!;
    expect(block.type === "flow" && block.html).toBe("<p></p>");
  });

  it("joins the flow blocks, in order, as the HTML the rest of the app reads", () => {
    const layout = pageLayoutSchema.parse({
      fontFamily: "font-sans",
      fontSize: "16px",
      blocks: [
        flow("b1", "<p>One</p>"),
        { type: "bento", id: "b2", images: [image], ratios: [50, 50], gap: 14, height: 250 },
        flow("b3", "<p>Two</p>"),
      ],
      stickyNotes: [],
    });
    expect(layoutToHtml(layout)).toBe("<p>One</p><p>Two</p>");
  });

  it("gives every block an id of its own", () => {
    expect(newBlockId("blk")).not.toBe(newBlockId("blk"));
  });
});
