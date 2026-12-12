import { describe, expect, it } from "vitest";
import {
  DRAWING_MAX,
  DRAWING_MIN,
  drawingSide,
  drawingSvg,
  drawingWords,
  parseDrawing,
  placeInDrawing,
  resizeDrawing,
  stretchPath,
  svgMarkup,
} from "../markup/drawing";
import { SHAPES, galleryItem } from "../markup/shape-catalogue";
import type { MarkupShape } from "../markup/schema";

const box = (over: Partial<Extract<MarkupShape, { kind: "shape" }>> = {}): MarkupShape => ({
  kind: "shape",
  id: "s1",
  colour: "blue",
  width: 2,
  shape: "rect",
  fill: "tint",
  text: "",
  x: 0.25,
  y: 0.25,
  w: 0.5,
  h: 0.5,
  ...over,
});

const arrow: MarkupShape = {
  kind: "line",
  id: "l1",
  colour: "red",
  width: 2,
  route: "straight",
  heads: "both",
  x1: 0.1,
  y1: 0.1,
  x2: 0.9,
  y2: 0.9,
};

describe("a drawing's stored marks", () => {
  it("keeps the marks that read and leaves out the rest", () => {
    const json = JSON.stringify([
      box(),
      { kind: "nonsense" },
      { kind: "text", id: "t", colour: "red", width: 2, x: 0.1, y: 0.1, text: "" },
      { kind: "redact", id: "r", colour: "ink", width: 2, x: 0, y: 0, w: 0.1, h: 0.1 },
      arrow,
    ]);
    expect(parseDrawing(json)?.map((s) => s.id)).toEqual(["s1", "l1"]);
  });

  it("reads nothing from what is not a list of marks", () => {
    expect(parseDrawing("{")).toBeNull();
    expect(parseDrawing('{"shapes":[]}')).toBeNull();
    expect(parseDrawing(null)).toBeNull();
    expect(parseDrawing("[]")).toEqual([]);
  });

  it("holds at most the marks a picture may", () => {
    const many = Array.from({ length: 260 }, (_, i) => box({ id: `s${i}` }));
    expect(parseDrawing(JSON.stringify(many))).toHaveLength(200);
  });

  it("keeps a size in whole pixels within its bounds", () => {
    expect(drawingSide("640", "width")).toBe(640);
    expect(drawingSide("12.6", "height")).toBe(DRAWING_MIN.height);
    expect(drawingSide("99999", "width")).toBe(DRAWING_MAX.width);
    expect(drawingSide("", "width")).toBeNull();
    expect(drawingSide("wide", "width")).toBeNull();
  });
});

describe("a drawing's picture", () => {
  it("is drawn from the marks: a shape's outline stretched to its box, a line with its heads", () => {
    const svg = svgMarkup(drawingSvg([box(), arrow], { width: 400, height: 200 }, "Drawing"));
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 400 200"/);
    // The box from (100, 50) to (300, 150): the rectangle's outline in those pixels.
    expect(svg).toContain('d="M100 50H300V150H100Z"');
    expect(svg).toContain('fill-opacity="0.18"');
    // A line with two heads: its stroke and a filled head at each end.
    expect(svg.match(/fill="#e11d48"><\/path>/g)).toHaveLength(2);
  });

  it("escapes the words and its name, so typed markup stays text", () => {
    const svg = svgMarkup(
      drawingSvg(
        [box({ text: '<script>alert(1)</script> & "x"' })],
        { width: 400, height: 200 },
        'Drawing: "<b>"',
      ),
    );
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<b>");
    expect(svg).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(svg).toContain('aria-label="Drawing: &quot;&lt;b&gt;&quot;"');
  });

  it("wraps a shape's words inside its box", () => {
    const svg = svgMarkup(
      drawingSvg(
        [box({ text: "one two three four five six seven eight", w: 0.2 })],
        { width: 400, height: 200 },
        "Drawing",
      ),
    );
    expect((svg.match(/<tspan/g) ?? []).length).toBeGreaterThan(1);
    expect(svg).toContain('overflow="hidden"');
  });

  it("names a drawing by its words", () => {
    expect(drawingWords([box({ text: " Start " }), arrow, box({ id: "s2", text: "End" })])).toBe(
      "Start, End",
    );
  });
});

describe("stretching a gallery outline", () => {
  it("leaves every outline as it was in its own 100 by 100 box", () => {
    const numbers = (d: string) =>
      d.match(/-?(?:\d+\.?\d*|\.\d+)/g)?.map((v) => Math.round(+v * 100));
    for (const [id, def] of Object.entries(SHAPES))
      for (const d of [def.d, (def as { detail?: string }).detail].filter((v): v is string =>
        Boolean(v),
      ))
        expect(numbers(stretchPath(d, 0, 0, 100, 100)), id).toEqual(numbers(d));
  });

  it("moves and scales points, and an arc's radii with its axes", () => {
    expect(stretchPath("M0 0L100 100", 10, 20, 200, 50)).toBe("M10 20L210 70");
    expect(stretchPath("M0 50A50 50 0 0 1 100 50Z", 0, 0, 200, 100)).toBe(
      "M0 50A100 50 0 0 1 200 50Z",
    );
    expect(stretchPath("M0 0H50V50", 0, 0, 200, 200)).toBe("M0 0H100V100");
  });
});

describe("resizing a drawing", () => {
  it("keeps each mark where it was on screen", () => {
    const resized = resizeDrawing(
      [box()],
      { width: 400, height: 200 },
      { width: 800, height: 400 },
    );
    expect(resized?.[0]).toMatchObject({ x: 0.125, y: 0.125, w: 0.25, h: 0.25 });
  });

  it("refuses a size that would leave a mark past where one may sit", () => {
    expect(
      resizeDrawing(
        [box({ x: 0.8, w: 0.2 })],
        { width: 400, height: 200 },
        { width: 100, height: 200 },
      ),
    ).toBeNull();
  });
});

describe("a shape put into a drawing", () => {
  it("sits in the middle at its usual size, and the next a step on", () => {
    const look = { id: "n", colour: "blue" as const, width: 2 };
    const first = placeInDrawing(galleryItem("shape:oval")!, { width: 640, height: 300 }, 0, look);
    expect(first).toMatchObject({ kind: "shape", shape: "oval", fill: "tint" });
    if (first?.kind !== "shape") throw new Error("not a shape");
    expect(first.x * 640 + (first.w * 640) / 2).toBeCloseTo(320);
    expect(first.y * 300 + (first.h * 300) / 2).toBeCloseTo(150);
    const second = placeInDrawing(galleryItem("shape:oval")!, { width: 640, height: 300 }, 1, look);
    if (second?.kind !== "shape") throw new Error("not a shape");
    expect(second.x * 640).toBeCloseTo(first.x * 640 + 16);
    expect(
      placeInDrawing(galleryItem("line:elbow-end")!, { width: 640, height: 300 }, 0, look),
    ).toMatchObject({ kind: "line", route: "elbow", heads: "end" });
  });
});
