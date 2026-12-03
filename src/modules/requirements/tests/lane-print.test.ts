import { describe, expect, it } from "vitest";
import type { ClusterBand, ClusterLayout } from "../canvas/cluster-layout";
import { LANE_HEADER_BLOCK } from "../canvas/lane-layout";
import { paginateLanes } from "../canvas/lane-print";
import { NODE_HEIGHT, type Point } from "../canvas/layout";

const ROW = NODE_HEIGHT + 24;
const GAP = 72;

const build = (lanes: { id: string; rows: number[] }[]): ClusterLayout => {
  const points = new Map<string, Point>();
  const bands: ClusterBand[] = [];
  let cursor = 0;
  for (const { id, rows } of lanes) {
    const top = cursor;
    rows.forEach((count, row) => {
      for (let card = 0; card < count; card += 1) {
        points.set(`${id}:${row}:${card}`, { x: card * 300, y: top + row * ROW });
      }
    });
    const bottom = top + (rows.length - 1) * ROW + NODE_HEIGHT;
    bands.push({ cluster: id, top, bottom });
    cursor = bottom + GAP;
  }
  return { points, bands };
};

const lane = (id: string, rows: number) => ({ id, rows: Array.from({ length: rows }, () => 1) });
const wholeHeight = (rows: number) => LANE_HEADER_BLOCK + (rows - 1) * ROW + NODE_HEIGHT;
const names = (pages: ReturnType<typeof paginateLanes>) =>
  pages.map((page) => page.slices.map((each) => each.cluster));

describe("paginateLanes", () => {
  it("has no pages for no lanes", () => {
    expect(paginateLanes({ points: new Map(), bands: [] }, 1000)).toEqual([]);
  });

  it("keeps lanes that fit together on a page, in lane order", () => {
    const layout = build([lane("a", 1), lane("b", 1), lane("c", 1)]);
    const pages = paginateLanes(layout, wholeHeight(1) * 3);
    expect(names(pages)).toEqual([["a", "b", "c"]]);
    expect(pages[0]!.slices.every((each) => !each.continued)).toBe(true);
  });

  it("moves a lane to the next page whole when it would not fit in what is left", () => {
    const layout = build([lane("a", 2), lane("b", 2), lane("c", 1)]);
    const pages = paginateLanes(layout, wholeHeight(2) + wholeHeight(1));
    expect(names(pages)).toEqual([["a"], ["b", "c"]]);
    for (const page of pages) expect(page.slices.every((each) => !each.continued)).toBe(true);
  });

  it("splits a lane taller than a page between card rows and marks the continuations", () => {
    const layout = build([lane("tall", 7)]);
    const pageHeight = LANE_HEADER_BLOCK + 3 * ROW;
    const pages = paginateLanes(layout, pageHeight);
    expect(pages).toHaveLength(3);
    expect(pages.map((page) => page.slices[0]!.continued)).toEqual([false, true, true]);

    const band = layout.bands[0]!;
    const slices = pages.flatMap((page) => page.slices);
    expect(slices[0]!.from).toBe(band.top);
    expect(slices.at(-1)!.to).toBe(band.bottom);
    slices.slice(1).forEach((each, index) => expect(each.from).toBe(slices[index]!.to));
    for (const page of pages) expect(page.height).toBeLessThanOrEqual(pageHeight);
  });

  it("never breaks through a card: every cut falls on a row boundary", () => {
    const layout = build([{ id: "tall", rows: [3, 1, 2, 4, 1, 2, 1, 3] }]);
    const pages = paginateLanes(layout, LANE_HEADER_BLOCK + 2 * ROW);
    const tops = new Set([...layout.points.values()].map((p) => p.y));
    const slices = pages.flatMap((page) => page.slices);
    for (const each of slices.slice(1)) expect(tops.has(each.from)).toBe(true);
    for (const point of layout.points.values()) {
      const holders = slices.filter((each) => point.y >= each.from && point.y < each.to);
      expect(holders).toHaveLength(1);
      expect(point.y + NODE_HEIGHT).toBeLessThanOrEqual(holders[0]!.to);
    }
  });

  it("starts the next lane in the room a tall lane's last page leaves", () => {
    const layout = build([lane("tall", 4), lane("short", 1)]);
    const pages = paginateLanes(layout, LANE_HEADER_BLOCK + 3 * ROW);
    expect(names(pages)).toEqual([["tall"], ["tall", "short"]]);
    expect(pages[1]!.slices.map((each) => each.continued)).toEqual([true, false]);
  });

  it("gives one row taller than the page a page of its own instead of looping", () => {
    const layout = build([lane("a", 1), lane("b", 1)]);
    const pages = paginateLanes(layout, 10);
    expect(names(pages)).toEqual([["a"], ["b"]]);
  });

  it("puts cards at one height in one row, never across two pages", () => {
    const layout = build([{ id: "wide", rows: [5, 5, 5] }]);
    const pages = paginateLanes(layout, LANE_HEADER_BLOCK + ROW);
    expect(pages).toHaveLength(3);
    for (const page of pages) expect(page.slices).toHaveLength(1);
  });

  it("refuses a page height that is not a positive number", () => {
    const layout = build([lane("a", 1)]);
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => paginateLanes(layout, bad), String(bad)).toThrow(RangeError);
    }
  });
});
