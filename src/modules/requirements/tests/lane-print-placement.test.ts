import { describe, expect, it } from "vitest";
import { LANE_HEADER_BLOCK } from "../canvas/lane-layout";
import { paginateLanes, placeForPrint } from "../canvas/lane-print";
import type { ClusterLayout } from "../canvas/cluster-layout";

const layout: ClusterLayout = {
  points: new Map([
    ["a", { x: 0, y: 0 }],
    ["b", { x: 300, y: 0 }],
    ["c", { x: 0, y: 400 }],
  ]),
  bands: [
    { cluster: "lane-1", top: 0, bottom: 150 },
    { cluster: "lane-2", top: 400, bottom: 550 },
  ],
};

describe("placeForPrint", () => {
  it("stacks the lanes of a page from its top, keeping each card's x and its distance from the lane top", () => {
    const pageHeight = 2 * (LANE_HEADER_BLOCK + 150) + 10;
    const pages = paginateLanes(layout, pageHeight);
    const placed = placeForPrint(pages, layout.points, pageHeight);
    expect(pages).toHaveLength(1);
    expect(placed.points.get("a")).toEqual({ x: 0, y: LANE_HEADER_BLOCK });
    expect(placed.points.get("b")).toEqual({ x: 300, y: LANE_HEADER_BLOCK });
    expect(placed.points.get("c")).toEqual({
      x: 0,
      y: LANE_HEADER_BLOCK + 150 + LANE_HEADER_BLOCK,
    });
    expect(placed.headers.map((h) => h.top)).toEqual([0, LANE_HEADER_BLOCK + 150]);
    expect(placed.height).toBe(pageHeight);
  });

  it("starts a lane that does not fit on the next page, at that page's top", () => {
    const pageHeight = LANE_HEADER_BLOCK + 150 + 20;
    const pages = paginateLanes(layout, pageHeight);
    const placed = placeForPrint(pages, layout.points, pageHeight);
    expect(pages).toHaveLength(2);
    expect(placed.points.get("c")).toEqual({ x: 0, y: pageHeight + LANE_HEADER_BLOCK });
    expect(placed.headers[1]).toEqual({ cluster: "lane-2", top: pageHeight, continued: false });
    expect(placed.height).toBe(2 * pageHeight);
  });

  it("places every card once and marks a lane that goes on from the page before", () => {
    const tall: ClusterLayout = {
      points: new Map([
        ["r1", { x: 0, y: 0 }],
        ["r2", { x: 0, y: 200 }],
      ]),
      bands: [{ cluster: "lane-1", top: 0, bottom: 350 }],
    };
    const pageHeight = LANE_HEADER_BLOCK + 200;
    const pages = paginateLanes(tall, pageHeight);
    const placed = placeForPrint(pages, tall.points, pageHeight);
    expect([...placed.points.keys()].sort()).toEqual(["r1", "r2"]);
    expect(placed.headers.map((h) => h.continued)).toEqual([false, true]);
    expect(placed.points.get("r2")).toEqual({ x: 0, y: pageHeight + LANE_HEADER_BLOCK });
  });

  it("is one empty page for nothing to print", () => {
    expect(placeForPrint([], new Map(), 500)).toEqual({
      points: new Map(),
      headers: [],
      height: 500,
    });
  });
});
