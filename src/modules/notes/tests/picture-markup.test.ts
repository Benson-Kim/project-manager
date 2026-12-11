import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { messages } from "@/lib/messages";
import {
  changesPicture,
  dragHandle,
  draggedShape,
  duplicateShape,
  exportSize,
  fillColour,
  flipMarkup,
  handleAt,
  handlesOf,
  hasRedaction,
  hitsShape,
  linePoints,
  moveShape,
  nextStep,
  placedShape,
  reconnect,
  reorder,
  resizeShape,
  reverseLine,
  rotateMarkup,
  shapeAt,
  shapeDef,
  shapeSites,
  siteNear,
  sitePoint,
  sitesOf,
  thinPoints,
  turnedSize,
  wrapLines,
} from "@/lib/markup/markup";
import { mentionsFile, noteFileIdOf } from "../notebook/picture-files";
import {
  GALLERY,
  GALLERY_GROUPS,
  galleryItem,
  lineAngles,
  linePath,
  galleryName,
  readRecent,
  RECENT_MAX,
  SHAPES,
  withRecent,
} from "@/lib/markup/shape-catalogue";
import {
  markupShapeSchema,
  pageImageSchema,
  type ImageMarkup,
  type MarkupShape,
} from "../schemas/page-layout";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
const session: Session = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: () => Promise.resolve(session),
  },
}));
vi.mock("@/lib/db", () => ({ execProc: vi.fn(() => Promise.resolve([])) }));
const getNoteWorkspace = vi.fn();
vi.mock("../repository/notes", async (original) => ({
  ...(await original<typeof import("../repository/notes")>()),
  getNoteWorkspace: (...args: unknown[]) => getNoteWorkspace(...args),
}));
const listAttachments = vi.fn();
const removeAttachment = vi.fn();
vi.mock("@/modules/file-storage/repository/attachments", () => ({
  listAttachments: (...args: unknown[]) => listAttachments(...args),
  removeAttachment: (...args: unknown[]) => removeAttachment(...args),
}));

const { purgeNotePicturesAction } = await import("../actions");

type Shape = Extract<MarkupShape, { kind: "shape" }>;
type Line = Extract<MarkupShape, { kind: "line" }>;
const look = { id: "k", colour: "red" as const, width: 2 };
const box = (over: Partial<Shape> = {}): Shape => ({
  kind: "shape",
  ...look,
  id: "r1",
  shape: "rect",
  fill: "none",
  text: "",
  x: 0.1,
  y: 0.2,
  w: 0.3,
  h: 0.4,
  ...over,
});
const line = (over: Partial<Line> = {}): Line => ({
  kind: "line",
  ...look,
  route: "straight",
  heads: "end",
  x1: 0,
  y1: 0.5,
  x2: 1,
  y2: 0.5,
  ...over,
});
const markup = (shapes: MarkupShape[]): ImageMarkup => ({ rotation: 0, flipX: false, shapes });
const OUT = { width: 1000, height: 1000 };

describe("the shape gallery", () => {
  const items = GALLERY_GROUPS.flatMap((g) => GALLERY[g]);

  it("has the sections of an office shapes menu, each well stocked", () => {
    expect(GALLERY_GROUPS).toEqual([
      "basic",
      "lines",
      "arrows",
      "callouts",
      "symbols",
      "flowchart",
      "stars",
    ]);
    for (const group of GALLERY_GROUPS) expect(GALLERY[group].length).toBeGreaterThanOrEqual(9);
    expect(Object.keys(SHAPES).length).toBeGreaterThanOrEqual(130);
  });

  it("names every choice, every section, within the message limit", () => {
    for (const item of items) {
      const label = messages.markup.shapeNames[galleryName(item)];
      expect(label, item.key).toBeTruthy();
      expect(label!.length).toBeLessThanOrEqual(90);
    }
    for (const group of GALLERY_GROUPS) expect(messages.markup.gallery[group]).toBeTruthy();
  });

  it("lists each choice once per section", () => {
    for (const group of GALLERY_GROUPS) {
      const keys = GALLERY[group].map((i) => i.key);
      expect(new Set(keys).size, group).toBe(keys.length);
    }
  });

  it("draws every shape from a well-formed path within its box", () => {
    for (const [id, def] of Object.entries(SHAPES)) {
      for (const d of [def.d, "detail" in def ? def.detail : undefined]) {
        if (!d) continue;
        expect(d, id).toMatch(/^M/);
        expect(d.replace(/[MLHVCSQAZ0-9.\s-]/gi, ""), id).toBe("");
        const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
        for (const n of numbers) {
          expect(n, id).toBeGreaterThanOrEqual(-10);
          expect(n, id).toBeLessThanOrEqual(110);
        }
      }
    }
  });

  it("finds a choice by its key, and nothing for an unknown one", () => {
    expect(galleryItem("shape:cloud")).toMatchObject({ type: "shape", shape: "cloud" });
    expect(galleryItem("line:elbow-both")).toMatchObject({ route: "elbow", heads: "both" });
    expect(galleryItem("tool:pen")).toMatchObject({ type: "tool", tool: "pen" });
    expect(galleryItem("shape:unicorn")).toBeNull();
  });

  it("keeps the recently used row fresh, short and readable", () => {
    expect(withRecent(["shape:rect", "shape:oval"], "shape:oval")).toEqual([
      "shape:oval",
      "shape:rect",
    ]);
    expect(withRecent([], "shape:unicorn")).toEqual([]);
    const many = items.slice(0, 40).map((i) => i.key);
    expect(many.reduce((list, key) => withRecent(list, key), [] as string[])).toHaveLength(
      RECENT_MAX,
    );
    expect(readRecent('["shape:cloud","nope",3]')).toEqual(["shape:cloud"]);
    expect(readRecent("not json")).toEqual([]);
    expect(readRecent(null)).toEqual([]);
  });

  it("draws a shape no longer in the gallery as a box", () => {
    expect(shapeDef("unicorn")).toBe(SHAPES.rect);
    expect(shapeDef("heart")).toBe(SHAPES.heart);
  });
});

describe("the gallery's symbols", () => {
  it("are not the basic shapes over again", () => {
    const basic = new Set(GALLERY.basic.map((item) => item.key));
    expect(GALLERY.symbols.filter((item) => basic.has(item.key))).toEqual([]);
  });
});

describe("lines", () => {
  it("runs straight, as an elbow, or as a curve", () => {
    expect(linePath(0, 0, 100, 50, "straight")).toBe("M0 0L100 50");
    expect(linePath(0, 0, 100, 50, "elbow")).toBe("M0 0L50 0L50 50L100 50");
    expect(linePath(0, 0, 100, 50, "curve")).toBe("M0 0C50 0 50 50 100 50");
  });

  it("meets an end held to a shape's top or bottom square on, up and down", () => {
    const down = { start: "h", end: "v" } as const;
    expect(linePath(0, 0, 100, 50, "elbow", down)).toBe("M0 0L100 0L100 50");
    expect(linePath(0, 0, 100, 50, "elbow", { start: "v", end: "v" })).toBe(
      "M0 0L0 25L100 25L100 50",
    );
    expect(linePath(0, 0, 100, 50, "curve", down)).toBe("M0 0C100 0 100 0 100 50");
    expect(lineAngles(0, 0, 100, 50, "elbow", down)).toEqual({ end: Math.PI / 2, start: Math.PI });
    expect(lineAngles(0, 50, 100, 0, "curve", { start: "v", end: "h" })).toEqual({
      end: 0,
      start: Math.PI / 2,
    });
    const held = { ...line({ x1: 0, y1: 0, x2: 0.1, y2: 0.05 }), route: "elbow" as const };
    const toTop = { ...held, to: { id: "b", site: "n" as const } };
    expect(linePoints(toTop, OUT)).toEqual([
      [0, 0],
      [100, 0],
      [100, 50],
    ]);
  });

  it("an elbow or a curve meets its ends running across, a straight line along itself", () => {
    expect(lineAngles(0, 0, 100, 100, "elbow")).toEqual({ end: 0, start: Math.PI });
    expect(lineAngles(100, 0, 0, 100, "curve").end).toBe(Math.PI);
    expect(lineAngles(0, 0, 100, 100, "straight").end).toBeCloseTo(Math.PI / 4);
  });

  it("is caught along its course, an elbow at its bend", () => {
    expect(hitsShape(line(), 500, 502, OUT)).toBe(true);
    expect(hitsShape(line(), 500, 600, OUT)).toBe(false);
    const elbow = line({ route: "elbow", x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.9 });
    expect(linePoints(elbow, OUT)).toHaveLength(4);
    expect(hitsShape(elbow, 500, 500, OUT)).toBe(true); // the upright in the middle
    expect(hitsShape(elbow, 300, 700, OUT)).toBe(false);
    const curve = line({ route: "curve", x1: 0.1, y1: 0.1, x2: 0.9, y2: 0.9 });
    expect(hitsShape(curve, 500, 500, OUT)).toBe(true);
  });
});

describe("picture markup geometry", () => {
  it("a quarter turn swaps width and height", () => {
    expect(turnedSize({ width: 400, height: 300 }, 90)).toEqual({ width: 300, height: 400 });
    expect(turnedSize({ width: 400, height: 300 }, 180)).toEqual({ width: 400, height: 300 });
  });

  it("saves at most 2560 px on the longest side, never upscaling", () => {
    expect(exportSize({ width: 5120, height: 2560 })).toEqual({ width: 2560, height: 1280 });
    expect(exportSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });

  it("turning carries the marks with the picture, and four turns come back", () => {
    const turned = rotateMarkup(markup([box()]), true);
    expect(turned.rotation).toBe(90);
    // (x, y) → (1 − y, x): corners (0.1, 0.2)–(0.4, 0.6) land at (0.4, 0.1)–(0.8, 0.4).
    expect(turned.shapes[0]).toMatchObject({
      x: expect.closeTo(0.4),
      y: expect.closeTo(0.1),
      w: expect.closeTo(0.4),
      h: expect.closeTo(0.3),
    });
    let back = markup([box(), line()]);
    for (let i = 0; i < 4; i += 1) back = rotateMarkup(back, true);
    expect(back.rotation).toBe(0);
    expect(back.shapes[0]).toMatchObject({ x: expect.closeTo(0.1), y: expect.closeTo(0.2) });
    expect(rotateMarkup(markup([line()]), true).shapes[0]).toMatchObject({
      x1: 0.5,
      y1: 0,
      x2: 0.5,
      y2: 1,
    });
  });

  it("a flip mirrors positions and toggles back", () => {
    const flipped = flipMarkup(markup([box()]));
    expect(flipped.flipX).toBe(true);
    expect(flipped.shapes[0]).toMatchObject({ x: expect.closeTo(0.6) });
    expect(flipMarkup(flipped).flipX).toBe(false);
  });

  it("moves every point of a mark", () => {
    expect(moveShape(line({ x1: 0, y1: 0, x2: 0.5, y2: 0.5 }), 0.1, 0.2)).toMatchObject({
      x1: 0.1,
      y1: 0.2,
      x2: 0.6,
      y2: 0.7,
    });
  });

  it("catches an outline by its edge, a filled shape or one with words by its area", () => {
    expect(hitsShape(box(), 100, 400, OUT)).toBe(true); // on the left edge
    expect(hitsShape(box(), 250, 400, OUT)).toBe(false); // well inside
    expect(hitsShape(box({ fill: "tint" }), 250, 400, OUT)).toBe(true);
    expect(hitsShape(box({ text: "Snag 4" }), 250, 400, OUT)).toBe(true);
    const step: MarkupShape = { kind: "step", ...look, id: "s", x: 0.25, y: 0.4, n: 1 };
    expect(shapeAt([box(), step], 250, 400, OUT)?.id).toBe("s");
    expect(shapeAt([box(), step], 900, 900, OUT)).toBeNull();
  });

  it("numbers steps one past the highest", () => {
    expect(nextStep([])).toBe(1);
    expect(
      nextStep([
        { kind: "step", ...look, id: "a", x: 0, y: 0, n: 1 },
        { kind: "step", ...look, id: "b", x: 0, y: 0, n: 4 },
      ]),
    ).toBe(5);
  });

  it("thins a long pen line to its budget", () => {
    const points = Array.from({ length: 40 }, (_, i) => i / 40);
    expect(thinPoints(points, 100)).toBe(points);
    expect(thinPoints(points, 10).length).toBe(20);
  });

  it("says when the picture changes and when something is redacted", () => {
    expect(changesPicture(null)).toBe(false);
    expect(changesPicture(markup([]))).toBe(false);
    expect(changesPicture({ ...markup([]), rotation: 90 })).toBe(true);
    expect(hasRedaction(markup([box()]))).toBe(false);
    expect(
      hasRedaction(
        markup([{ kind: "redact", ...look, x: 0, y: 0, w: 0.1, h: 0.1, style: "solid" }]),
      ),
    ).toBe(true);
  });

  it("fills with nothing, a see-through tint, or the colour", () => {
    expect(fillColour("red", "none")).toBeNull();
    expect(fillColour("red", "solid")).toBe("#e11d48");
    expect(fillColour("red", "tint")).toBe("#e11d482e");
  });

  it("wraps a shape's words to its width, keeping typed lines", () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapLines("Fix the leaking valve today", 120, measure)).toEqual([
      "Fix the",
      "leaking",
      "valve today",
    ]);
    expect(wrapLines("Line one\nLine two", 1000, measure)).toEqual(["Line one", "Line two"]);
  });
});

describe("resize handles", () => {
  it("a box has eight, a line one at each end, a label none", () => {
    expect(handlesOf(box(), OUT).map((h) => h.id)).toEqual([
      "nw",
      "n",
      "ne",
      "e",
      "se",
      "s",
      "sw",
      "w",
    ]);
    expect(handlesOf(line(), OUT).map((h) => h.id)).toEqual(["start", "end"]);
    expect(handlesOf({ kind: "text", ...look, x: 0, y: 0, text: "Hi" }, OUT)).toEqual([]);
  });

  it("finds the handle under the pointer", () => {
    expect(handleAt(box(), 400, 600, OUT, 8)).toBe("se");
    expect(handleAt(box(), 250, 200, OUT, 8)).toBe("n");
    expect(handleAt(box(), 250, 400, OUT, 8)).toBeNull();
  });

  it("dragging a corner moves only its edges; past the far side the box turns round", () => {
    expect(dragHandle(box(), "se", 0.6, 0.9)).toMatchObject({
      x: 0.1,
      y: 0.2,
      w: expect.closeTo(0.5),
      h: expect.closeTo(0.7),
    });
    expect(dragHandle(box(), "e", 0.0, 0.99)).toMatchObject({
      x: 0,
      w: expect.closeTo(0.1),
      h: expect.closeTo(0.4),
    });
    expect(dragHandle(line(), "start", 0.2, 0.3)).toMatchObject({ x1: 0.2, y1: 0.3, x2: 1 });
  });
});

describe("drawing and placing marks", () => {
  it("drags out a shape, Shift keeping its sides equal on screen", () => {
    const spec = { kind: "shape", shape: "oval", fill: "tint" } as const;
    expect(draggedShape(spec, look, { x: 0.5, y: 0.5 }, { x: 0.2, y: 0.4 }, OUT)).toMatchObject({
      kind: "shape",
      shape: "oval",
      fill: "tint",
      x: 0.2,
      y: 0.4,
      w: expect.closeTo(0.3),
      h: expect.closeTo(0.1),
    });
    const square = draggedShape(
      spec,
      look,
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.2 },
      { width: 2000, height: 1000 },
      true,
    );
    expect((square as Shape).w * 2000).toBeCloseTo((square as Shape).h * 1000);
  });

  it("drags out a line from where it starts to where it ends", () => {
    expect(
      draggedShape(
        { kind: "line", route: "elbow", heads: "both" },
        look,
        { x: 0.9, y: 0.1 },
        { x: 0.1, y: 0.8 },
        OUT,
      ),
    ).toMatchObject({ x1: 0.9, y1: 0.1, x2: 0.1, y2: 0.8, route: "elbow", heads: "both" });
  });

  it("Enter places each kind of mark near the middle, stepped so marks never stack", () => {
    const specs = [
      { kind: "shape", shape: "cloud", fill: "none" },
      { kind: "line", route: "curve", heads: "end" },
      { kind: "pen" },
      { kind: "highlight" },
      { kind: "step" },
      { kind: "redact", style: "pixelate" },
    ] as const;
    for (const spec of specs)
      expect(markupShapeSchema.safeParse(placedShape(spec, look, [])).success).toBe(true);
    const first = placedShape(specs[0], look, []) as Shape;
    const second = placedShape(specs[0], look, [first]) as Shape;
    expect(second.x).toBeGreaterThan(first.x);
    expect(placedShape({ kind: "highlight" }, look, [])).toMatchObject({
      kind: "pen",
      highlight: true,
    });
  });

  it("Alt + arrows resize a shape from its right and bottom, never below 1%", () => {
    expect(resizeShape(box(), 0.1, -0.05)).toMatchObject({
      w: expect.closeTo(0.4),
      h: expect.closeTo(0.35),
    });
    expect(resizeShape(box(), -1, -1)).toMatchObject({ w: 0.01, h: 0.01 });
    expect(resizeShape(line({ x1: 0.1, x2: 0.5 }), 0.1, 0)).toMatchObject({ x1: 0.1, x2: 0.6 });
    const text: MarkupShape = { kind: "text", ...look, x: 0.2, y: 0.2, text: "Fix" };
    expect(resizeShape(text, 0.1, 0.1)).toBe(text);
  });

  it("a duplicate sits a little down and right, a step taking the next number", () => {
    const step: MarkupShape = { kind: "step", ...look, x: 0.5, y: 0.5, n: 1 };
    expect(duplicateShape(step, "copy", [step])).toMatchObject({
      id: "copy",
      n: 2,
      x: 0.53,
      y: 0.53,
    });
    expect(duplicateShape(box(), "copy", [box()])).toMatchObject({
      id: "copy",
      x: expect.closeTo(0.13),
    });
  });
});

describe("connection points", () => {
  const OUTSIDE = { width: 1000, height: 1000 };
  const shapeA = box({ id: "a", x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  const shapeB = box({ id: "b", x: 0.6, y: 0.6, w: 0.2, h: 0.1 });
  const held = (over: Partial<Line> = {}): Line => ({
    ...line({ x1: 0.3, y1: 0.2, x2: 0.6, y2: 0.65 }),
    id: "l1",
    from: { id: "a", site: "e" },
    to: { id: "b", site: "w" },
    ...over,
  });

  it("puts a point in the middle of each side when no canvas can trace the outline", () => {
    expect(shapeSites("triangle")).toEqual({ n: [50, 0], e: [100, 50], s: [50, 100], w: [0, 50] });
    expect(sitePoint(shapeA, "e")).toEqual({ x: expect.closeTo(0.3), y: expect.closeTo(0.2) });
    expect(sitesOf(shapeA, OUTSIDE).map((s) => s.site)).toEqual(["n", "e", "s", "w"]);
    expect(sitesOf(line(), OUTSIDE)).toEqual([]);
  });

  it("finds the nearest point within reach, of any shape", () => {
    expect(siteNear([shapeA, shapeB], 305, 203, OUTSIDE, 10)).toMatchObject({
      id: "a",
      site: "e",
    });
    expect(siteNear([shapeA, shapeB], 598, 652, OUTSIDE, 10)).toMatchObject({
      id: "b",
      site: "w",
    });
    expect(siteNear([shapeA, shapeB], 450, 450, OUTSIDE, 10)).toBeNull();
  });

  it("keeps a held line on its shapes when they move or change size", () => {
    const moved = moveShape(shapeA, 0.1, 0.05);
    const [, , after] = reconnect([moved, shapeB, held()]);
    expect(after).toMatchObject({ x1: expect.closeTo(0.4), y1: expect.closeTo(0.25) });
    const grown = { ...shapeB, w: 0.4, h: 0.3 };
    const [, , stretched] = reconnect([shapeA, grown, held()]);
    expect(stretched).toMatchObject({ x2: expect.closeTo(0.6), y2: expect.closeTo(0.75) });
  });

  it("lets go of a shape that is gone, and keeps where the end was", () => {
    const [, after] = reconnect([shapeA, held()]);
    expect(after).toMatchObject({ x2: 0.6, y2: 0.65, to: undefined });
    expect((after as Line).from).toEqual({ id: "a", site: "e" });
  });

  it("lets go when the line itself is moved, copied or its end pushed by the keys", () => {
    expect(moveShape(held(), 0.1, 0)).toMatchObject({ from: undefined, to: undefined });
    expect(duplicateShape(held(), "copy", [])).toMatchObject({ from: undefined, to: undefined });
    expect(resizeShape(held(), 0.01, 0)).toMatchObject({ to: undefined });
    expect((resizeShape(held(), 0.01, 0) as Line).from).toEqual({ id: "a", site: "e" });
  });

  it("stays held through a quarter turn and a flip", () => {
    const start = markup([shapeA, shapeB, held()]);
    const turned = rotateMarkup(start, true).shapes[2] as Line;
    expect(turned.from).toEqual({ id: "a", site: "s" });
    expect(turned.to).toEqual({ id: "b", site: "n" });
    const a = rotateMarkup(start, true).shapes[0] as Shape;
    expect(turned.x1).toBeCloseTo(sitePoint(a, "s").x);
    expect(turned.y1).toBeCloseTo(sitePoint(a, "s").y);
    const flipped = flipMarkup(start).shapes[2] as Line;
    expect(flipped.from).toEqual({ id: "a", site: "w" });
    expect(flipped.to).toEqual({ id: "b", site: "e" });
  });

  it("reads a line's held ends, and drops ones that make no sense", () => {
    const parsed = markupShapeSchema.parse(held());
    expect(parsed).toMatchObject({ from: { id: "a", site: "e" }, to: { id: "b", site: "w" } });
    const bad = markupShapeSchema.parse({ ...held(), from: { id: "a", site: "middle" }, to: 4 });
    expect(bad).toMatchObject({ from: undefined, to: undefined });
    expect(markupShapeSchema.parse(line())).not.toHaveProperty("from.id");
  });
});

describe("stacking and reversing", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => box({ id }));
  const ids = (shapes: MarkupShape[]) => shapes.map((s) => s.id).join("");
  const all = [a!, b!, c!, d!];

  it("brings a mark to the front or a step forward, sends it back or a step back", () => {
    expect(ids(reorder(all, "b", "front"))).toBe("acdb");
    expect(ids(reorder(all, "b", "forward"))).toBe("acbd");
    expect(ids(reorder(all, "c", "backward"))).toBe("acbd");
    expect(ids(reorder(all, "c", "back"))).toBe("cabd");
    expect(ids(reorder(all, "d", "forward"))).toBe("abcd");
    expect(ids(reorder(all, "a", "backward"))).toBe("abcd");
    expect(ids(reorder(all, "zz", "front"))).toBe("abcd");
  });

  it("reverses a line: its ends and what they hold swap", () => {
    const l = {
      ...line({ x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.4 }),
      from: { id: "a", site: "e" as const },
    };
    expect(reverseLine(l)).toMatchObject({
      x1: 0.3,
      y1: 0.4,
      x2: 0.1,
      y2: 0.2,
      from: undefined,
      to: { id: "a", site: "e" },
    });
    expect(reverseLine(a!)).toBe(a);
  });

  it("puts a box's handles outside it when asked, clear of its connection points", () => {
    const shape = box({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
    const out = { width: 1000, height: 1000 };
    const padded = handlesOf(shape, out, 10);
    expect(padded.find((h) => h.id === "nw")).toMatchObject({ x: 90, y: 90 });
    expect(padded.find((h) => h.id === "e")).toMatchObject({ x: 310, y: 200 });
    expect(handleAt(shape, 310, 200, out, 4, 10)).toBe("e");
    expect(handleAt(shape, 300, 200, out, 4, 10)).toBeNull();
  });
});

describe("the files behind a picture", () => {
  it("reads a note attachment from a picture address, and nothing else", () => {
    expect(noteFileIdOf("/api/files/42?owner=note")).toBe(42);
    expect(noteFileIdOf("/api/files/42?owner=note&inline=1")).toBe(42);
    expect(noteFileIdOf("/api/files/42?owner=project")).toBeNull();
    expect(noteFileIdOf("https://example.com/a.png")).toBeNull();
    expect(noteFileIdOf(null)).toBeNull();
  });

  it("finds a file in layout JSON or page HTML, and not a longer id", () => {
    expect(mentionsFile(['{"src":"/api/files/42?owner=note"}'], 42)).toBe(true);
    expect(mentionsFile(['<img src="/api/files/42?owner=note">'], 42)).toBe(true);
    expect(mentionsFile(['{"src":"/api/files/420?owner=note"}'], 42)).toBe(false);
    expect(mentionsFile([null, ""], 42)).toBe(false);
  });
});

describe("picture schema", () => {
  const base = {
    id: "img-1",
    src: "/api/files/2?owner=note",
    align: "center",
    filters: {},
  };

  it("reads a picture saved before markup existed", () => {
    const parsed = pageImageSchema.parse(base);
    expect(parsed.originalSrc).toBeNull();
    expect(parsed.markup).toBeNull();
  });

  it("keeps valid marks and an original", () => {
    const parsed = pageImageSchema.parse({
      ...base,
      originalSrc: "/api/files/1?owner=note",
      markup: {
        rotation: 90,
        flipX: true,
        shapes: [
          box({ text: "Snag 4", fill: "tint" }),
          { kind: "text", id: "t", colour: "blue", width: 2, x: 0.5, y: 0.5, text: "Fix this" },
        ],
      },
    });
    expect(parsed.originalSrc).toBe("/api/files/1?owner=note");
    expect(parsed.markup?.rotation).toBe(90);
    expect(parsed.markup?.shapes).toHaveLength(2);
  });

  it("reads marks drawn before the gallery as the line and shapes that replaced them", () => {
    const parsed = pageImageSchema.parse({
      ...base,
      originalSrc: "/api/files/1?owner=note",
      markup: {
        rotation: 0,
        flipX: false,
        shapes: [
          { kind: "arrow", id: "a", colour: "red", width: 2, x1: 0, y1: 0, x2: 1, y2: 1 },
          { kind: "rect", id: "b", colour: "blue", width: 2, x: 0, y: 0, w: 0.5, h: 0.5 },
          { kind: "ellipse", id: "c", colour: "green", width: 2, x: 0, y: 0, w: 0.5, h: 0.5 },
        ],
      },
    });
    expect(parsed.markup?.shapes).toEqual([
      expect.objectContaining({ kind: "line", heads: "end", route: "straight" }),
      expect.objectContaining({ kind: "shape", shape: "rect", fill: "none", text: "" }),
      expect.objectContaining({ kind: "shape", shape: "oval" }),
    ]);
  });

  it("refuses an odd rotation by falling back to none", () => {
    expect(
      pageImageSchema.parse({ ...base, markup: { rotation: 45, flipX: false, shapes: [] } }).markup
        ?.rotation,
    ).toBe(0);
  });
});

describe("purgeNotePicturesAction", () => {
  beforeEach(() => {
    getNoteWorkspace.mockReset();
    listAttachments.mockReset();
    removeAttachment.mockReset();
  });

  it("removes only this note's files that no page points at", async () => {
    getNoteWorkspace.mockResolvedValue({
      note: {},
      sections: [],
      tabs: [
        { LayoutJson: '{"src":"/api/files/11?owner=note"}', Content: "<p></p>" },
        { LayoutJson: null, Content: '<img src="/api/files/12?owner=note">' },
      ],
    });
    listAttachments.mockResolvedValue([
      { FileAttachmentId: 11, RowVer: 1 },
      { FileAttachmentId: 12, RowVer: 2 },
      { FileAttachmentId: 13, RowVer: 3 },
    ]);
    const result = await purgeNotePicturesAction({
      noteId: 5,
      fileAttachmentIds: [11, 12, 13, 13, 99],
    });
    expect(result.ok).toBe(true);
    expect(removeAttachment).toHaveBeenCalledTimes(1);
    expect(removeAttachment).toHaveBeenCalledWith("note", 13, 3, 7);
    if (result.ok) expect(result.data.removed).toEqual([13]);
  });
});
