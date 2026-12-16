import { describe, expect, it } from "vitest";
import { freeSpot, offsetFromWords, placeByWords } from "../components/board-stickies";
import type { CrossLinkItem } from "../schemas/cross-link";
import { updateCrossLinkInput } from "../schemas/cross-link";
import { pageOfPassage, passageAt, withoutSpace } from "../schemas/passage";

const WORDS = { x: 400, top: 200, bottom: 220 };

function linkWith(fromWords: { x: number; y: number } | null): CrossLinkItem {
  return { here: { fromWords } } as CrossLinkItem;
}

describe("a link's note beside its words", () => {
  it("sits just under the end of the words until somebody moves it", () => {
    expect(placeByWords(linkWith(null), WORDS)).toMatchObject({ x: 400, y: 224 });
  });

  it("goes with the words, as far from them as it was dragged", () => {
    const away = offsetFromWords({ x: 460, y: 120 }, WORDS);
    const moved = { x: 310, top: 700, bottom: 720 };
    expect(placeByWords(linkWith(away), WORDS)).toMatchObject({ x: 460, y: 120 });
    expect(placeByWords(linkWith(away), moved)).toMatchObject({ x: 370, y: 620 });
  });

  it("folds to a mark at the words, wherever the note was dragged", () => {
    const mark = { x: 400, y: 198 };
    expect(placeByWords(linkWith(null), WORDS).mark).toEqual(mark);
    expect(placeByWords(linkWith({ x: -300, y: 500 }), WORDS).mark).toEqual(mark);
  });

  it("stays on the page when the words are near its edge", () => {
    expect(placeByWords(linkWith({ x: -900, y: -900 }), WORDS)).toMatchObject({ x: 0, y: 0 });
  });

  it("puts a second note made from the same words beside the first, not over it", () => {
    const first = { x: 400, y: 224 };
    const second = freeSpot(first, [first]);
    expect(second).toEqual({ x: 416, y: 240 });
    expect(freeSpot(first, [first, second])).toEqual({ x: 432, y: 256 });
    expect(freeSpot(first, [])).toEqual(first);
  });
});

describe("saving how far a note is from its words", () => {
  const base = { crossLinkId: 1, linkTitle: "Pack", color: "yellow", rowVer: 1 };

  it("names the end it belongs to", () => {
    const fromWords = { x: -20, y: 40 };
    expect(updateCrossLinkInput.safeParse({ ...base, fromWords }).success).toBe(false);
    expect(updateCrossLinkInput.safeParse({ ...base, side: "A", fromWords }).success).toBe(true);
  });

  it("refuses a distance no page has, and half of one", () => {
    const save = (fromWords: unknown) =>
      updateCrossLinkInput.safeParse({ ...base, side: "A", fromWords }).success;
    expect(save({ x: 20_001, y: 0 })).toBe(false);
    expect(save({ x: 1.5, y: 0 })).toBe(false);
    expect(save({ x: 5 })).toBe(false);
  });
});

describe("pageOfPassage", () => {
  const pages = ["First the budget is agreed by Amina.", "Later the budget is spent by June."].map(
    withoutSpace,
  );
  const select = (page: string, words: string) => {
    const start = page.indexOf(withoutSpace(words));
    return passageAt(page, start, start + withoutSpace(words).length, words)!;
  };

  it("tells which page the words were chosen on when both pages have them", () => {
    expect(pageOfPassage(pages, select(pages[0]!, "the budget"))).toBe(0);
    expect(pageOfPassage(pages, select(pages[1]!, "the budget"))).toBe(1);
  });

  it("is nothing when no page has them", () => {
    const gone = { exact: "a schedule", prefix: "", suffix: "" };
    expect(pageOfPassage(pages, gone)).toBeNull();
  });
});
