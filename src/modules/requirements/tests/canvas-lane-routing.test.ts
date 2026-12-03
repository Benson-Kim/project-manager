import { describe, expect, it } from "vitest";
import { orthogonalPoints, type Point } from "@/lib/connector-route";
import { PLAIN_STYLE } from "@/lib/connector-style";
import { headerStrips, LANE_HEADER_HEIGHT, laneHeaderTop } from "../canvas/lane-layout";
import {
  clearOfStrips,
  layoutLinks,
  STANDOFF,
  STRIP_CLEARANCE,
  type LaidEdge,
  type Strip,
} from "../canvas/link-layout";

const band = { cluster: "lane-2", top: 300, bottom: 450, left: 0, right: 1000 };
const [strip] = headerStrips([band]) as [Strip];

const levelRuns = (points: readonly Point[]) =>
  points.flatMap((a, i) => {
    const b = points[i + 1];
    return b && a.y === b.y && a.x !== b.x ? [{ y: a.y, from: a.x, to: b.x }] : [];
  });
const alongStrip = (points: readonly Point[]) =>
  levelRuns(points).some((run) => run.y >= strip.top && run.y <= strip.bottom);

const p = (x: number, y: number): Point => ({ x, y });

describe("headerStrips", () => {
  it("is the header's own box: LANE_HEADER_HEIGHT tall over the lane's width", () => {
    expect(strip).toEqual({
      top: laneHeaderTop(band),
      bottom: laneHeaderTop(band) + LANE_HEADER_HEIGHT,
      left: 0,
      right: 1000,
    });
  });

  it("makes one strip per lane and none for no lanes", () => {
    expect(
      headerStrips([band, { ...band, cluster: "lane-3", top: 600, bottom: 700 }]),
    ).toHaveLength(2);
    expect(headerStrips([])).toEqual([]);
  });
});

describe("clearOfStrips", () => {
  const through = orthogonalPoints(p(100, 200), "bottom", p(400, 300), "top", STANDOFF);

  it("leaves a line that never lies along a strip exactly as it was", () => {
    const clear = [p(0, 0), p(50, 0), p(50, 100), p(200, 100)];
    expect(clearOfStrips(clear, [strip])).toEqual(clear);
  });

  it("hands back the very same points when there are no strips, so a plain canvas routes as before", () => {
    expect(clearOfStrips(through, [])).toBe(through);
  });

  it("moves a level run along the header to just above it and lets the uprights run on", () => {
    expect(through[2]?.y).toBe(250);
    expect(alongStrip(through)).toBe(true);
    const moved = clearOfStrips(through, [strip]);
    expect(moved).toEqual([
      p(100, 200),
      p(100, strip.top - STRIP_CLEARANCE),
      p(400, strip.top - STRIP_CLEARANCE),
      p(400, 300),
    ]);
    expect(alongStrip(moved)).toBe(false);
  });

  it("moves it below the header when that is nearer", () => {
    const low = [p(100, 200), p(100, 270), p(400, 270), p(400, 300)];
    const moved = clearOfStrips(low, [strip]);
    expect(levelRuns(moved)[0]?.y).toBe(strip.bottom + STRIP_CLEARANCE);
  });

  it("lets an upright run cross the strip, since a link may pass between lanes", () => {
    const across = [p(100, 100), p(100, 400)];
    expect(clearOfStrips(across, [strip])).toEqual(across);
  });

  it("ignores a level run that is clear of the strip's width", () => {
    const beside = [p(1200, 200), p(1200, 250), p(1500, 250), p(1500, 300)];
    expect(clearOfStrips(beside, [strip])).toEqual(beside);
  });

  it("adds a corner rather than move the end of a line that starts or ends in a strip", () => {
    const start = clearOfStrips([p(100, 250), p(400, 250), p(400, 500)], [strip]);
    expect(start[0]).toEqual(p(100, 250));
    expect(alongStrip(start)).toBe(false);
    expect(start.at(-1)).toEqual(p(400, 500));
    const end = clearOfStrips([p(100, 100), p(100, 250), p(400, 250)], [strip]);
    expect(end.at(-1)).toEqual(p(400, 250));
    expect(alongStrip(end)).toBe(false);
  });

  it("gives the same line when it is run again, and never turns a corner into a slant", () => {
    const once = clearOfStrips(through, [strip]);
    expect(clearOfStrips(once, [strip])).toEqual(once);
    once.forEach((a, i) => {
      const b = once[i + 1];
      if (b) expect(a.x === b.x || a.y === b.y).toBe(true);
    });
  });
});

describe("layoutLinks round lane headers", () => {
  const rects = new Map([
    ["a", { x: 0, y: 50, width: 200, height: 150 }],
    ["b", { x: 300, y: 300, width: 200, height: 150 }],
  ]);
  const link: LaidEdge = {
    id: "e",
    source: "a",
    target: "b",
    style: { ...PLAIN_STYLE, sourceSide: "bottom", targetSide: "top" },
    branch: null,
  };

  it("keeps a styled angled link off the header, and draws it as before without lanes", () => {
    const without = layoutLinks([link], rects).get("e")?.points ?? [];
    expect(alongStrip(without)).toBe(true);
    const lanes = layoutLinks([link], rects, [strip]).get("e")?.points ?? [];
    expect(alongStrip(lanes)).toBe(false);
    expect(layoutLinks([link], rects, []).get("e")).toEqual(layoutLinks([link], rects).get("e"));
  });

  it("does not bend a straight or curved line, which have no level runs to move", () => {
    const straight = { ...link, style: { ...link.style!, shape: "straight" as const } };
    expect(layoutLinks([straight], rects, [strip]).get("e")).toEqual(
      layoutLinks([straight], rects).get("e"),
    );
  });
});
