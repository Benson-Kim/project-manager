import { describe, expect, it } from "vitest";
import "@/lib/rich-text/sanitize";
import {
  alignMarks,
  boundsOfAll,
  copyMarks,
  groupMarks,
  isOneGroup,
  joinMarks,
  moveMarks,
  sizeMarks,
  spaceMarks,
  turnedBounds,
  turnMarks,
  ungroupMarks,
  withGroups,
} from "@/lib/markup/arrange";
import { drawingSvg, drawingWords, svgMarkup } from "@/lib/markup/drawing";
import { crossings, cutPath, hopsAt } from "@/lib/markup/line-cuts";
import { lineDrawing, linePoints, reconnect, sitePoint } from "@/lib/markup/markup";
import { marksBottom } from "@/lib/markup/page-marks";
import { pageMarkSchema, type MarkupShape } from "@/lib/markup/schema";
import {
  emptyPageLayout,
  pageLayoutSchema,
  readPageMarks,
} from "@/modules/notes/schemas/page-layout";

const OUT = { width: 1000, height: 1000 };
const shape = (id: string, x: number, y: number, extra: object = {}): MarkupShape =>
  ({
    kind: "shape",
    id,
    shape: "rect",
    text: "",
    colour: "blue",
    width: 2,
    x,
    y,
    w: 0.1,
    h: 0.1,
    ...extra,
  }) as MarkupShape;
const line = (id: string, p: [number, number, number, number], extra: object = {}): MarkupShape =>
  ({
    kind: "line",
    id,
    colour: "blue",
    width: 2,
    route: "straight",
    x1: p[0],
    y1: p[1],
    x2: p[2],
    y2: p[3],
    heads: "end",
    ...extra,
  }) as MarkupShape;
const picture = (id: string, extra: object = {}): MarkupShape =>
  ({
    kind: "image",
    id,
    colour: "blue",
    width: 2,
    src: "/api/files/7?owner=note",
    x: 0.4,
    y: 0.4,
    w: 0.2,
    h: 0.1,
    ...extra,
  }) as MarkupShape;
const by = (shapes: readonly MarkupShape[], id: string) =>
  shapes.find((s) => s.id === id) as MarkupShape & { x: number; y: number; w: number; h: number };

describe("grouping", () => {
  const grouped = groupMarks(
    [shape("a", 0, 0), picture("p"), shape("c", 0.8, 0.8)],
    ["a", "p"],
    "g1",
  );

  it("picks a group whole, a shape and a picture alike", () => {
    expect(withGroups(grouped, ["a"]).sort()).toEqual(["a", "p"]);
    expect(isOneGroup(grouped.filter((s) => s.id !== "c"))).toBe(true);
  });

  it("comes apart again", () => {
    expect(withGroups(ungroupMarks(grouped, ["a", "p"]), ["a"])).toEqual(["a"]);
  });

  it("copies as a group of its own", () => {
    let n = 0;
    const copies = copyMarks(grouped.slice(0, 2), () => `n${++n}`, grouped, 0.01, 0.01);
    expect(copies).toHaveLength(2);
    expect(copies[0].group).toBe(copies[1].group);
    expect(copies[0].group).not.toBe("g1");
  });
});

describe("aligning and spacing", () => {
  const three = [shape("a", 0.1, 0.1), shape("b", 0.3, 0.5), shape("c", 0.7, 0.2)];

  it("lines up edges and middles", () => {
    const left = alignMarks(three, ["a", "b", "c"], "left", OUT);
    for (const id of ["a", "b", "c"]) expect(by(left, id).x).toBeCloseTo(0.1);
    const middle = alignMarks(three, ["a", "b"], "middle", OUT);
    expect(by(middle, "a").y).toBeCloseTo(by(middle, "b").y);
    expect(by(middle, "c").y).toBeCloseTo(0.2);
  });

  it("leaves equal gaps between three", () => {
    const spaced = spaceMarks(three, ["a", "b", "c"], "across", OUT);
    const gap = (l: string, r: string) => by(spaced, r).x - by(spaced, l).x - 0.1;
    expect(gap("a", "b")).toBeCloseTo(gap("b", "c"));
  });

  it("moves a group as one thing", () => {
    const grouped = groupMarks(three, ["a", "b"], "g");
    const top = alignMarks(grouped, ["a", "b", "c"], "left", OUT);
    expect(by(top, "b").x - by(top, "a").x).toBeCloseTo(0.2);
  });
});

describe("turning", () => {
  it("turns one mark about its own middle", () => {
    const [turned] = turnMarks([picture("p")], ["p"], 90, OUT);
    expect((turned as { angle?: number }).angle).toBe(90);
    const box = turnedBounds(turned, OUT);
    expect(box.w).toBeCloseTo(100);
    expect(box.h).toBeCloseTo(200);
  });

  it("turns several about their shared middle, and back to where they were", () => {
    const start = [shape("a", 0.1, 0.1), shape("b", 0.5, 0.1)];
    const there = turnMarks(start, ["a", "b"], 30, OUT);
    const back = turnMarks(there, ["a", "b"], -30, OUT);
    expect(by(back, "a").x).toBeCloseTo(0.1);
    expect(by(back, "b").y).toBeCloseTo(0.1);
    expect((by(back, "a") as { angle?: number }).angle ?? 0).toBe(0);
  });

  it("draws the turn in the saved picture", () => {
    const svg = svgMarkup(drawingSvg([shape("a", 0.1, 0.1, { angle: 45 })], OUT, "x"));
    expect(svg).toMatch(/transform="rotate\(45 /);
  });
});

describe("links", () => {
  const ends = [shape("a", 0.1, 0.1), picture("p", { x: 0.6, y: 0.6 })];
  const look = { id: "l", colour: "blue" as const, width: 2 };
  const joined = [
    ...ends,
    joinMarks(ends[0], ends[1], look, { route: "elbow", heads: "end" }, OUT)!,
  ];

  it("joins a shape to a picture and follows either when it moves", () => {
    const link = joined.find((s) => s.kind === "line")!;
    expect(link).toBeDefined();
    const moved = reconnect(moveMarks(joined, ["p"], 0.1, 0), OUT);
    const before = linePoints(link as never, OUT).at(-1)!;
    const after = linePoints(moved.find((s) => s.kind === "line") as never, OUT).at(-1)!;
    expect(after[0] - before[0]).toBeCloseTo(100);
  });

  it("keeps to the side of a turned shape", () => {
    const flat = sitePoint(shape("a", 0.1, 0.1) as never, "e", OUT);
    const turned = sitePoint(shape("a", 0.1, 0.1, { angle: 90 }) as never, "e", OUT);
    expect(turned.x).toBeLessThan(flat.x);
    expect(turned.y).toBeGreaterThan(flat.y);
  });
});

describe("lines that cross", () => {
  const under = line("u", [0.5, 0.1, 0.5, 0.9]);

  it("finds where, and cuts the line there", () => {
    expect(
      crossings(
        [
          [0, 0],
          [10, 0],
        ],
        [
          [5, -5],
          [5, 5],
        ],
      ),
    ).toEqual([5]);
    const path = cutPath(
      [
        [0, 0],
        [10, 0],
      ],
      hopsAt([5], 1, "gap"),
      1,
    );
    expect(path.match(/M/g)).toHaveLength(2);
  });

  it.each(["arc", "gap", "square"] as const)("jumps it with %s", (jump) => {
    const over = line("o", [0.1, 0.5, 0.9, 0.5], { jump });
    const plain = line("o", [0.1, 0.5, 0.9, 0.5]);
    expect(lineDrawing(over as never, OUT, [under, over])).not.toEqual(
      lineDrawing(plain as never, OUT, [under, plain]),
    );
  });

  it("carries words, which search and readers get too", () => {
    const worded = line("o", [0.1, 0.5, 0.9, 0.5], { text: "approves" });
    expect(drawingWords([worded, picture("p", { alt: "Site plan" })])).toMatch(
      /approves[\s\S]*Site plan/,
    );
    expect(svgMarkup(drawingSvg([worded], OUT, "x"))).toContain("approves");
  });
});

describe("sizing", () => {
  it("sizes a group about the far corner, keeping its proportions", () => {
    const start = [shape("a", 0.1, 0.1), shape("b", 0.3, 0.3)];
    const sized = sizeMarks(start, ["a", "b"], "se", 700, 700, OUT);
    const box = boundsOfAll(sized, OUT)!;
    expect(box.x).toBeCloseTo(100);
    expect(box.w).toBeCloseTo(box.h);
    expect(box.w).toBeGreaterThan(300);
  });
});

describe("marks on a page", () => {
  it("takes a stored picture, and no address outside the app", () => {
    expect(pageMarkSchema.safeParse(picture("p")).success).toBe(true);
    for (const src of [
      "https://evil.test/a.png",
      "javascript:alert(1)",
      "data:image/svg+xml,<svg/>",
      "/api/files/7?owner=project",
    ])
      expect(pageMarkSchema.safeParse(picture("p", { src })).success, src).toBe(false);
  });

  it("reads a page saved before there were any, and drops only a mark that does not read", () => {
    expect(pageLayoutSchema.safeParse(emptyPageLayout()).success).toBe(true);
    expect(readPageMarks(undefined)).toBeUndefined();
    expect(readPageMarks([picture("p"), { kind: "nonsense" }])).toHaveLength(1);
  });

  it("makes room for the lowest mark", () => {
    expect(marksBottom([])).toBe(0);
    expect(marksBottom([shape("a", 0, 1)])).toBe(902);
  });
});
