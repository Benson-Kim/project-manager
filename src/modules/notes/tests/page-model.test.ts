import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import type { PageImage, PageLayout } from "../schemas/page-layout";
import {
  SNAP_HARMONICS,
  clampWidth,
  countWords,
  equalizeBento,
  filterStyle,
  findImage,
  formatPageNumber,
  mapImage,
  newFlowBlock,
  newImage,
  newStickyNote,
  pairImages,
  readingMinutes,
  shadowStyle,
  shapeClass,
  snapWidth,
  splitBento,
  swapBento,
  toRoman,
  unpairBento,
  widthForAlign,
} from "../notebook/page-model";

/**
 * The page's layout rules (ADR-0084): what a resize settles on, where a picture may sit, how a
 * pair is made and taken apart, and what the footer and header read.
 */

const labels = { pageOf: messages.notes.pageOf };

function picture(overrides: Partial<PageImage> = {}): PageImage {
  return newImage({ title: "Atrium", src: "/api/files/1?owner=note" }, overrides);
}

function layoutOf(...blocks: PageLayout["blocks"]): PageLayout {
  return { fontFamily: "font-sans", fontSize: "16px", blocks, stickyNotes: [] };
}

describe("page widths", () => {
  it("snaps to a harmonic only when the width comes close enough", () => {
    for (const harmonic of SNAP_HARMONICS) expect(snapWidth(harmonic)).toBe(harmonic);
    expect(snapWidth(51)).toBe(50);
    expect(snapWidth(47)).toBe(50);
    expect(snapWidth(42)).toBeNull();
  });

  it("keeps a width inside what the sheet can show", () => {
    expect(clampWidth(5)).toBe(20);
    expect(clampWidth(999)).toBe(140);
    expect(clampWidth(63.4)).toBe(63);
  });

  it("gives a picture the width its place asks for", () => {
    expect(widthForAlign("float-left", 100)).toBe(46);
    expect(widthForAlign("float-right", 60)).toBe(60);
    expect(widthForAlign("breakout", 40)).toBe(114);
    expect(widthForAlign("center", 130)).toBe(100);
  });
});

describe("page furniture", () => {
  it("numbers a page in the style the tab is set to", () => {
    expect(formatPageNumber("hidden", 0, 3, labels)).toBe("");
    expect(formatPageNumber("x-slash-y", 1, 3, labels)).toBe("2 / 3");
    expect(formatPageNumber("roman", 3, 4, labels)).toBe("IV / IV");
    expect(formatPageNumber(null, 0, 2, labels)).toBe(messages.notes.pageOf(1, 2));
  });

  it("writes small numbers in roman", () => {
    expect(toRoman(1)).toBe("I");
    expect(toRoman(9)).toBe("IX");
    expect(toRoman(14)).toBe("XIV");
  });

  it("counts the words of a page and how long it reads", () => {
    expect(countWords("  ")).toBe(0);
    expect(countWords("one two   three\nfour")).toBe(4);
    expect(readingMinutes(0)).toBe(1);
    expect(readingMinutes(600)).toBe(3);
  });
});

describe("picture looks", () => {
  it("falls back to the rounded shape it is drawn with", () => {
    expect(shapeClass("arch")).toContain("rounded-t-");
    expect(shapeClass("not-a-shape")).toBe("rounded-xl");
  });

  it("drops the shadow entirely when the picture asks for none", () => {
    expect(shadowStyle({ shadow: "none", accent: "#000000" })).toBe("none");
    expect(shadowStyle({ shadow: "ambient", accent: "#36C" })).toContain("#36C");
  });

  it("builds the optical filter from the picture's own values", () => {
    const style = filterStyle({
      exposure: 105,
      clarity: 118,
      warmth: 0,
      saturation: 112,
      preset: "mono",
    });
    expect(style).toContain("brightness(105%)");
    expect(style).toContain("grayscale(100%)");
  });
});

describe("blocks and pairs", () => {
  it("finds a picture wherever it sits", () => {
    const loose = picture();
    const layout = layoutOf(newFlowBlock("<p>Text</p>", loose));
    expect(findImage(layout, loose.id)?.inBento).toBe(false);
    expect(findImage(layout, "missing")).toBeNull();
  });

  it("changes one picture and leaves the rest of the page alone", () => {
    const first = picture();
    const second = picture();
    const layout = layoutOf(newFlowBlock("<p>A</p>", first), newFlowBlock("<p>B</p>", second));
    const changed = mapImage(layout, second.id, (image) => ({ ...image, widthPct: 50 }));
    expect(findImage(changed, second.id)?.image.widthPct).toBe(50);
    expect(findImage(changed, first.id)?.image.widthPct).toBe(first.widthPct);
  });

  it("pairs two pictures into one strip and keeps the words around them", () => {
    const left = picture();
    const right = picture();
    const layout = layoutOf(newFlowBlock("<p>Keep me</p>", left), newFlowBlock("<p></p>", right));
    const paired = pairImages(layout, right.id, left.id);
    const bento = paired.blocks.find((b) => b.type === "bento");
    expect(bento && bento.type === "bento" && bento.images.map((i) => i.id)).toEqual([
      left.id,
      right.id,
    ]);
    // The dragged picture's empty block goes; the one with words stays, without its picture.
    expect(paired.blocks.filter((b) => b.type === "flow")).toHaveLength(1);
    expect(findImage(paired, left.id)?.inBento).toBe(true);
  });

  it("keeps a block whose only words are a list when its picture joins a strip", () => {
    const left = picture();
    const right = picture();
    const layout = layoutOf(
      newFlowBlock("<ul><li>Keep me</li></ul>", left),
      newFlowBlock("<p></p>", right),
    );
    const paired = pairImages(layout, right.id, left.id);
    expect(paired.blocks.filter((b) => b.type === "flow")).toHaveLength(1);
  });

  it("refuses to pair a picture with itself or with one already in a strip", () => {
    const left = picture();
    const right = picture();
    const layout = layoutOf(newFlowBlock("<p></p>", left), newFlowBlock("<p></p>", right));
    expect(pairImages(layout, left.id, left.id)).toBe(layout);
    const paired = pairImages(layout, right.id, left.id);
    expect(pairImages(paired, left.id, right.id)).toBe(paired);
  });

  it("splits, equalizes and swaps a strip within its bounds", () => {
    const left = picture();
    const right = picture();
    const paired = pairImages(
      layoutOf(newFlowBlock("<p></p>", left), newFlowBlock("<p></p>", right)),
      right.id,
      left.id,
    );
    const bentoId = paired.blocks.find((b) => b.type === "bento")!.id;

    const narrow = splitBento(paired, bentoId, 5);
    const narrowBlock = narrow.blocks.find((b) => b.id === bentoId);
    expect(narrowBlock?.type === "bento" && narrowBlock.ratios).toEqual([20, 80]);

    const even = equalizeBento(narrow, bentoId);
    const evenBlock = even.blocks.find((b) => b.id === bentoId);
    expect(evenBlock?.type === "bento" && evenBlock.ratios).toEqual([50, 50]);

    const swapped = swapBento(even, bentoId);
    const swappedBlock = swapped.blocks.find((b) => b.id === bentoId);
    expect(swappedBlock?.type === "bento" && swappedBlock.images.map((i) => i.id)).toEqual([
      right.id,
      left.id,
    ]);
  });

  it("puts both pictures back in the flow when a pair is taken apart", () => {
    const left = picture();
    const right = picture();
    const paired = pairImages(
      layoutOf(newFlowBlock("<p></p>", left), newFlowBlock("<p></p>", right)),
      right.id,
      left.id,
    );
    const bentoId = paired.blocks.find((b) => b.type === "bento")!.id;
    const apart = unpairBento(paired, bentoId);
    expect(apart.blocks.every((b) => b.type === "flow")).toBe(true);
    expect(findImage(apart, left.id)?.image.widthPct).toBe(85);
    expect(findImage(apart, right.id)?.inBento).toBe(false);
  });
});

describe("sticky notes", () => {
  it("staggers each new note so one never hides another", () => {
    const first = newStickyNote([]);
    const second = newStickyNote([first]);
    expect(second.x).toBeGreaterThan(first.x);
    expect(second.y).toBeGreaterThan(first.y);
    expect(first.text).toBe("");
  });
});
