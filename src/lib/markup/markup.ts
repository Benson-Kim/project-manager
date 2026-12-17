import {
  MARKUP_SITES,
  type ImageMarkup,
  type MarkupColour,
  type MarkupFill,
  type MarkupShape,
  type MarkupSite,
} from "./schema";
import {
  crossings,
  cutPath,
  distances,
  hopsAt,
  insideRect,
  pointAlong,
  type LineCut,
} from "./line-cuts";
import {
  isShapeId,
  lineAngles,
  lineCourse,
  linePath,
  type LineAxes,
  SHAPES,
  type LineHeads,
  type LineRoute,
  type ShapeDef,
  type ShapeId,
} from "./shape-catalogue";

/**
 * Picture markup (ADR-0087): lines (straight, elbow or curved, with arrowheads or none), the
 * gallery's shapes (shape-catalogue.ts) with a fill and words inside, pen and highlighter, text,
 * numbered steps and redaction, drawn over a note's picture, which can also be turned and
 * flipped. Kept apart from React: the editor's preview and the saved copy are drawn by the same
 * `drawPicture`, so what is on screen is what is saved.
 *
 * Positions are fractions (0..1) of the picture as turned, so the marks fit any size it is drawn.
 */

export const MARKUP_HEX: Record<MarkupColour, string> = {
  red: "#e11d48",
  amber: "#f59e0b",
  green: "#16a34a",
  blue: "#2563eb",
  ink: "#0f172a",
  white: "#ffffff",
};

/** The colour that reads on top of each markup colour (a step's number, a label's halo). */
export const ON_HEX: Record<MarkupColour, string> = {
  red: "#ffffff",
  amber: "#0f172a",
  green: "#ffffff",
  blue: "#ffffff",
  ink: "#ffffff",
  white: "#0f172a",
};

export const EMPTY_MARKUP: ImageMarkup = { rotation: 0, flipX: false, shapes: [] };

/** The longest side of a saved copy: sharp on any page, never a huge upload. */
export const EXPORT_MAX_SIDE = 2560;

export interface Size {
  width: number;
  height: number;
  /** The side strokes and words are sized by, when not the longest: a page that grows keeps them. */
  unit?: number;
}

type Line = Extract<MarkupShape, { kind: "line" }>;
type ShapeMark = Extract<MarkupShape, { kind: "shape" }>;
type ImageMark = Extract<MarkupShape, { kind: "image" }>;
type BoxMark = Extract<MarkupShape, { kind: "shape" | "redact" | "image" }>;
type Point = [number, number];

const isBox = (shape: MarkupShape): shape is BoxMark =>
  shape.kind === "shape" || shape.kind === "redact" || shape.kind === "image";

/** The marks a line's end may be held to. */
export const isJoinable = (shape: MarkupShape): shape is ShapeMark | ImageMark =>
  shape.kind === "shape" || shape.kind === "image";

/** A surface of equal sides, for marks whose turn does not depend on its proportions. */
const SQUARE: Size = { width: 1, height: 1 };

/** A mark's turn in degrees; a line, a stroke, a step and a redaction carry none. */
export const angleOf = (shape: MarkupShape): number =>
  "angle" in shape && shape.angle ? shape.angle : 0;

/** Degrees brought within a full turn, the way a mark keeps them; none when upright. */
export function cleanAngle(degrees: number): number | undefined {
  const turn = Math.round((((degrees % 360) + 360) % 360) * 10) / 10;
  return turn === 0 || turn === 360 ? undefined : turn;
}

/** A point turned about another, clockwise as seen on screen. */
export function turnPoint([x, y]: Point, [cx, cy]: Point, degrees: number): Point {
  if (degrees === 0) return [x, y];
  const a = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
}

/** About how wide a character of the words is, as a share of the font size (600 weight). */
export const CHAR_WIDTH = 0.58;

/** The picture's size once turned: a quarter turn swaps width and height. */
export function turnedSize(natural: Size, rotation: ImageMarkup["rotation"]): Size {
  return rotation === 90 || rotation === 270
    ? { width: natural.height, height: natural.width }
    : { width: natural.width, height: natural.height };
}

/** The size to save at: the picture's own, scaled down to EXPORT_MAX_SIDE on its longest side. */
export function exportSize(turned: Size, maxSide = EXPORT_MAX_SIDE): Size {
  const scale = Math.min(1, maxSide / Math.max(turned.width, turned.height, 1));
  return {
    width: Math.max(1, Math.round(turned.width * scale)),
    height: Math.max(1, Math.round(turned.height * scale)),
  };
}

/** One step of stroke, in pixels, for a picture drawn at `out`. */
export function strokeUnit(out: Size): number {
  return Math.max(1.5, (out.unit ?? Math.max(out.width, out.height)) / 400);
}

/** A mark's line width in pixels: thin, medium or thick. */
export function strokeWidth(shape: Pick<MarkupShape, "width">, out: Size): number {
  return strokeUnit(out) * (shape.width === 1 ? 1 : shape.width === 3 ? 3 : 2);
}

/** A text mark's (or a shape's words') font size in pixels. */
export function textSize(shape: Pick<MarkupShape, "width">, out: Size): number {
  return strokeUnit(out) * (shape.width === 1 ? 6 : shape.width === 3 ? 11 : 8);
}

/** A step marker's radius in pixels. */
export function stepRadius(shape: Pick<MarkupShape, "width">, out: Size): number {
  return strokeUnit(out) * (shape.width === 1 ? 5 : shape.width === 3 ? 9 : 7);
}

/** An arrowhead's length in pixels. */
export function headSize(shape: Pick<MarkupShape, "width">, out: Size): number {
  return strokeWidth(shape, out) * 4 + strokeUnit(out) * 3;
}

/** What a step of the whole surface is on each axis of one that keeps its own unit. */
export function perUnit(out: Size | null): { x: number; y: number } {
  return out?.unit ? { x: out.unit / out.width, y: out.unit / out.height } : { x: 1, y: 1 };
}

/** A box from two corners in any order. */
export function boxFrom(x1: number, y1: number, x2: number, y2: number) {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

/** The next number for a step marker: one past the highest on the picture. */
export function nextStep(shapes: readonly MarkupShape[]): number {
  return shapes.reduce((n, s) => (s.kind === "step" ? Math.max(n, s.n) : n), 0) + 1;
}

/** Keeps a drawn pen line within the point budget by dropping every other point when full. */
export function thinPoints(points: number[], max: number): number[] {
  if (points.length / 2 <= max) return points;
  const kept: number[] = [];
  for (let i = 0; i < points.length; i += 4) kept.push(points[i]!, points[i + 1]!);
  return kept;
}

/** A shape's outline from the gallery; one no longer in it draws as a box. */
export function shapeDef(id: string): ShapeDef {
  return isShapeId(id) ? SHAPES[id] : SHAPES.rect;
}

// ── Turning ──────────────────────────────────────────────────────────────────────────────

export function mapPoints(shape: MarkupShape, f: (p: Point) => Point): MarkupShape {
  switch (shape.kind) {
    case "line": {
      const [x1, y1] = f([shape.x1, shape.y1]);
      const [x2, y2] = f([shape.x2, shape.y2]);
      return { ...shape, x1, y1, x2, y2 };
    }
    case "shape":
    case "image":
    case "redact": {
      const [ax, ay] = f([shape.x, shape.y]);
      const [bx, by] = f([shape.x + shape.w, shape.y + shape.h]);
      return { ...shape, ...boxFrom(ax, ay, bx, by) };
    }
    case "pen": {
      const points: number[] = [];
      for (let i = 0; i < shape.points.length; i += 2) {
        const [x, y] = f([shape.points[i]!, shape.points[i + 1]!]);
        points.push(x, y);
      }
      return { ...shape, points };
    }
    case "text":
    case "step": {
      const [x, y] = f([shape.x, shape.y]);
      return { ...shape, x, y };
    }
  }
}

/**
 * A quarter turn clockwise (or back), carrying the marks with the picture. A shape keeps its own
 * outline as it is: only where it sits, and the box it fills, turn. `turned` is the surface's size
 * afterwards.
 */
export function rotateMarkup(
  markup: ImageMarkup,
  clockwise: boolean,
  turned: Size = SQUARE,
): ImageMarkup {
  const turn = (clockwise ? 90 : 270) as 90 | 270;
  const rotation = ((markup.rotation + turn) % 360) as ImageMarkup["rotation"];
  const f = clockwise ? ([x, y]: Point): Point => [1 - y, x] : ([x, y]: Point): Point => [y, 1 - x];
  const sides: Record<MarkupSite, MarkupSite> = clockwise
    ? { n: "e", e: "s", s: "w", w: "n" }
    : { n: "w", w: "s", s: "e", e: "n" };
  return {
    ...markup,
    rotation,
    shapes: reconnect(
      markup.shapes.map((s) => turnSites(mapPoints(s, f), sides)),
      turned,
    ),
  };
}

/** A line's held ends moved to the side of the shape that now faces where they were. */
function turnSites(shape: MarkupShape, sides: Record<MarkupSite, MarkupSite>): MarkupShape {
  if (shape.kind !== "line") return shape;
  const turn = (end: Line["from"]) => (end ? { ...end, site: sides[end.site] } : end);
  return { ...shape, from: turn(shape.from), to: turn(shape.to) };
}

/** A turned mark leans the other way in a mirror. */
const mirrored = (shape: MarkupShape): MarkupShape =>
  angleOf(shape) ? ({ ...shape, angle: cleanAngle(-angleOf(shape)) } as MarkupShape) : shape;

/** A mirror left to right, carrying the marks with it (text stays readable: only its place moves). */
export function flipMarkup(markup: ImageMarkup, out: Size = SQUARE): ImageMarkup {
  return {
    ...markup,
    flipX: !markup.flipX,
    shapes: reconnect(
      markup.shapes.map((s) =>
        turnSites(mirrored(mapPoints(s, ([x, y]) => [1 - x, y])), {
          n: "n",
          e: "w",
          s: "s",
          w: "e",
        }),
      ),
      out,
    ),
  };
}

/**
 * Marks kept where they are on screen when the surface they sit on is resized (a drawing in text,
 * ADR-0088): positions are fractions of it, so each is scaled by the old size over the new.
 */
export function scaleMarks(shapes: readonly MarkupShape[], sx: number, sy: number): MarkupShape[] {
  return shapes.map((s) => mapPoints(s, ([x, y]) => [x * sx, y * sy]));
}

/**
 * A mark moved by (dx, dy), as fractions of the picture. A line moved on its own lets go of the
 * shapes it was held to.
 */
export function moveShape(shape: MarkupShape, dx: number, dy: number): MarkupShape {
  const moved = mapPoints(shape, ([x, y]) => [x + dx, y + dy]);
  return moved.kind === "line" ? { ...moved, from: undefined, to: undefined } : moved;
}

// ── Lines as points ────────────────────────────────────────────────────────────────────────

/** Which way a line's ends run: up and down where held to a shape's top or bottom. */
export function lineAxes(shape: Line): LineAxes {
  const axis = (end: Line["from"]) => {
    const side = end?.faces ?? end?.site;
    return side === "n" || side === "s" ? "v" : "h";
  };
  return { start: axis(shape.from), end: axis(shape.to) };
}

/** A course between two points as points in pixels, a curve sampled in `steps`. */
function coursePoints(
  [x1, y1]: Point,
  [x2, y2]: Point,
  route: LineRoute,
  axes: LineAxes,
  steps: number,
): Point[] {
  if (route === "straight")
    return [
      [x1, y1],
      [x2, y2],
    ];
  const course = lineCourse(x1, y1, x2, y2, route, axes);
  if (route === "elbow") return [[x1, y1], ...course, [x2, y2]];
  const [[ax, ay], [bx, by]] = course as [Point, Point];
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const t = i / steps;
    const u = 1 - t;
    return [
      u * u * u * x1 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x2,
      u * u * u * y1 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y2,
    ];
  });
}

/** A line's course as points in pixels (a curve sampled), for finding it under the pointer. */
export function linePoints(shape: Line, out: Size): Point[] {
  return coursePoints(
    [shape.x1 * out.width, shape.y1 * out.height],
    [shape.x2 * out.width, shape.y2 * out.height],
    shape.route,
    lineAxes(shape),
    24,
  );
}

/** Where a line's words go: their rows, centred halfway along it, and the box they take. */
export function lineWords(shape: Line, out: Size) {
  const points = linePoints(shape, out);
  const along = distances(points);
  const length = along.at(-1) ?? 0;
  const [x, y] = pointAlong(points, along, length / 2);
  const size = textSize(shape, out);
  const wide = (s: string) => s.length * size * CHAR_WIDTH;
  const text = shape.text?.trim() ?? "";
  const rows = text ? wrapLines(text, Math.max(size * 10, length * 0.6), wide) : [];
  const w = Math.max(0, ...rows.map(wide)) + size * 0.8;
  const h = rows.length * size * 1.25 + size * 0.2;
  return { x, y, size, rows, box: { x: x - w / 2, y: y - h / 2, w, h } };
}

/** What draws a line: its path, and each head's point and direction. */
export interface LineDrawing {
  d: string;
  heads: { x: number; y: number; angle: number }[];
  head: number;
}

/**
 * A line as it is drawn among `all` the marks: its path along its route, broken where its words
 * sit and hopping over the lines it crosses when it has a jump. Of two lines that both hop, the
 * one in front does. An end with a head stops short of the point, so the head stays sharp.
 */
export function lineDrawing(shape: Line, out: Size, all: readonly MarkupShape[] = []): LineDrawing {
  const tipStart: Point = [shape.x1 * out.width, shape.y1 * out.height];
  const tipEnd: Point = [shape.x2 * out.width, shape.y2 * out.height];
  const axes = lineAxes(shape);
  const angles = lineAngles(...tipStart, ...tipEnd, shape.route, axes);
  const head = headSize(shape, out);
  const trim =
    Math.hypot(tipEnd[0] - tipStart[0], tipEnd[1] - tipStart[1]) > head * 1.5 ? head * 0.6 : 0;
  const back = ([x, y]: Point, angle: number): Point => [
    r2(x - Math.cos(angle) * trim),
    r2(y - Math.sin(angle) * trim),
  ];
  const start: Point = shape.heads === "both" ? back(tipStart, angles.start) : tipStart;
  const end: Point = shape.heads === "none" ? tipEnd : back(tipEnd, angles.end);
  const heads = [
    ...(shape.heads === "none" ? [] : [{ x: tipEnd[0], y: tipEnd[1], angle: angles.end }]),
    ...(shape.heads === "both" ? [{ x: tipStart[0], y: tipStart[1], angle: angles.start }] : []),
  ];
  const points = coursePoints(start, end, shape.route, axes, 48);
  const reach = strokeWidth(shape, out) * 1.5 + strokeUnit(out) * 4;
  const cuts = lineCuts(shape, points, out, all, reach, head);
  const d =
    cuts.length > 0
      ? cutPath(points, cuts, reach)
      : linePath(r2(start[0]), r2(start[1]), r2(end[0]), r2(end[1]), shape.route, axes);
  return { d, heads, head };
}

function lineCuts(
  shape: Line,
  points: Point[],
  out: Size,
  all: readonly MarkupShape[],
  reach: number,
  head: number,
): LineCut[] {
  const words = shape.text?.trim() ? insideRect(points, lineWords(shape, out).box) : [];
  const gaps = words.map((span): LineCut => ({ ...span, style: "gap" }));
  if (!shape.jump) return gaps;
  const mine = all.findIndex((s) => s.id === shape.id);
  const length = distances(points).at(-1) ?? 0;
  // Near its own ends a hop would run into the head, or the shape the line is held to.
  const from = reach + (shape.heads === "both" ? head : 0);
  const to = length - reach - (shape.heads === "none" ? 0 : head * 0.4);
  const at = all
    .flatMap((other, i) =>
      other.kind !== "line" || other.id === shape.id || (other.jump && i > mine)
        ? []
        : crossings(points, linePoints(other, out)),
    )
    .filter((s) => s > from && s < to)
    .filter((s) => !gaps.some((gap) => s + reach > gap.from && s - reach < gap.to))
    .sort((a, b) => a - b);
  return [...gaps, ...hopsAt(at, reach, shape.jump)];
}

// ── Finding a mark under the pointer ────────────────────────────────────────────────────────

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function nearPolyline(points: readonly Point[], px: number, py: number, reach: number): boolean {
  if (points.length === 1) return Math.hypot(px - points[0]![0], py - points[0]![1]) <= reach;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (distanceToSegment(px, py, a[0], a[1], b[0], b[1]) <= reach) return true;
  }
  return false;
}

/**
 * The box a mark covers before it is turned, in pixels on a picture drawn at `out` (text is
 * estimated).
 */
export function shapeBounds(shape: MarkupShape, out: Size) {
  const W = out.width;
  const H = out.height;
  switch (shape.kind) {
    case "line":
      return boxFrom(shape.x1 * W, shape.y1 * H, shape.x2 * W, shape.y2 * H);
    case "shape":
    case "image":
    case "redact":
      return { x: shape.x * W, y: shape.y * H, w: shape.w * W, h: shape.h * H };
    case "pen": {
      const xs = shape.points.filter((_, i) => i % 2 === 0).map((v) => v * W);
      const ys = shape.points.filter((_, i) => i % 2 === 1).map((v) => v * H);
      return boxFrom(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
    case "text": {
      const size = textSize(shape, out);
      return { x: shape.x * W, y: shape.y * H, w: shape.text.length * size * 0.58, h: size * 1.3 };
    }
    case "step": {
      const r = stepRadius(shape, out);
      return { x: shape.x * W - r, y: shape.y * H - r, w: r * 2, h: r * 2 };
    }
  }
}

/** The middle of a mark's box, in pixels: what it turns about. */
export function middleOf(shape: MarkupShape, out: Size): Point {
  const b = shapeBounds(shape, out);
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/** A shape's outline (and its detail lines) as paths in pixels; null where Path2D is missing. */
export function shapePaths(
  shape: ShapeMark,
  out: Size,
): { main: Path2D; detail: Path2D | null; def: ShapeDef } | null {
  if (typeof Path2D === "undefined" || typeof DOMMatrix === "undefined") return null;
  const def = shapeDef(shape.shape);
  const matrix = new DOMMatrix()
    .translate(shape.x * out.width, shape.y * out.height)
    .scale((shape.w * out.width) / 100, (shape.h * out.height) / 100);
  const main = new Path2D();
  main.addPath(new Path2D(def.d), matrix);
  let detail: Path2D | null = null;
  if (def.detail) {
    detail = new Path2D();
    detail.addPath(new Path2D(def.detail), matrix);
  }
  return { main, detail, def };
}

/**
 * Whether the point (px, py), in pixels on a picture drawn at `out`, touches the mark. Outlines
 * are caught by their edge, so a mark inside one stays reachable; a filled shape, or one holding
 * words, by its whole area. With a canvas `ctx` a shape is caught along its real outline, without
 * one by its box.
 */
export function hitsShape(
  shape: MarkupShape,
  x: number,
  y: number,
  out: Size,
  ctx?: CanvasRenderingContext2D | null,
): boolean {
  // Where the point is as the mark sees it, so a turned one is tried as if it were upright.
  const [px, py] = turnPoint([x, y], middleOf(shape, out), -angleOf(shape));
  const tolerance = Math.max(6, strokeWidth(shape, out) * 1.5);
  if (shape.kind === "line") {
    const { box, rows } = lineWords(shape, out);
    const onWords =
      rows.length > 0 && px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h;
    return onWords || nearPolyline(linePoints(shape, out), px, py, tolerance);
  }
  if (shape.kind === "pen") {
    const points: Point[] = [];
    for (let i = 0; i + 1 < shape.points.length; i += 2)
      points.push([shape.points[i]! * out.width, shape.points[i + 1]! * out.height]);
    return nearPolyline(points, px, py, shape.highlight ? tolerance * 3 : tolerance);
  }
  const b = shapeBounds(shape, out);
  const inBox =
    px >= b.x - tolerance &&
    px <= b.x + b.w + tolerance &&
    py >= b.y - tolerance &&
    py <= b.y + b.h + tolerance;
  if (shape.kind !== "shape" || !inBox) return inBox;
  const solid = shape.fill !== "none" || shape.text.trim() !== "";
  const paths = ctx ? shapePaths(shape, out) : null;
  if (paths && ctx) {
    const rule = paths.def.evenOdd ? "evenodd" : "nonzero";
    if (solid && !paths.def.open && ctx.isPointInPath(paths.main, px, py, rule)) return true;
    ctx.save();
    ctx.lineWidth = tolerance * 2;
    const onEdge =
      ctx.isPointInStroke(paths.main, px, py) ||
      (paths.detail !== null && ctx.isPointInStroke(paths.detail, px, py));
    ctx.restore();
    return onEdge;
  }
  if (solid) return true;
  const deep =
    px > b.x + tolerance &&
    px < b.x + b.w - tolerance &&
    py > b.y + tolerance &&
    py < b.y + b.h - tolerance;
  return !deep;
}

/** The top-most mark under the point, or null. */
export function shapeAt(
  shapes: readonly MarkupShape[],
  px: number,
  py: number,
  out: Size,
  ctx?: CanvasRenderingContext2D | null,
): MarkupShape | null {
  for (let i = shapes.length - 1; i >= 0; i -= 1)
    if (hitsShape(shapes[i]!, px, py, out, ctx)) return shapes[i]!;
  return null;
}

// ── Resize handles ─────────────────────────────────────────────────────────────────────────

/** The smallest a box may be made. */
const MIN_SPAN = 0.01;

export const BOX_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof BOX_HANDLES)[number] | "start" | "end";

/**
 * The handles a selected mark shows, in pixels: eight round a box, one at each end of a line.
 * `pad` sets a box's handles that far outside it, clear of its connection points.
 */
export function handlesOf(
  shape: MarkupShape,
  out: Size,
  pad = 0,
): { id: Handle; x: number; y: number }[] {
  if (shape.kind === "line")
    return [
      { id: "start", x: shape.x1 * out.width, y: shape.y1 * out.height },
      { id: "end", x: shape.x2 * out.width, y: shape.y2 * out.height },
    ];
  if (!isBox(shape)) return [];
  const b = shapeBounds(shape, out);
  const [l, c, rt] = [b.x - pad, b.x + b.w / 2, b.x + b.w + pad];
  const [t, m, bt] = [b.y - pad, b.y + b.h / 2, b.y + b.h + pad];
  const middle = middleOf(shape, out);
  const corners: { id: Handle; x: number; y: number }[] = [
    { id: "nw", x: l, y: t },
    { id: "n", x: c, y: t },
    { id: "ne", x: rt, y: t },
    { id: "e", x: rt, y: m },
    { id: "se", x: rt, y: bt },
    { id: "s", x: c, y: bt },
    { id: "sw", x: l, y: bt },
    { id: "w", x: l, y: m },
  ];
  return corners.map((h) => {
    const [x, y] = turnPoint([h.x, h.y], middle, angleOf(shape));
    return { id: h.id, x, y };
  });
}

/** The handle under the point, within `reach` pixels. */
export function handleAt(
  shape: MarkupShape,
  px: number,
  py: number,
  out: Size,
  reach: number,
  pad = 0,
): Handle | null {
  return (
    handlesOf(shape, out, pad).find((h) => Math.hypot(px - h.x, py - h.y) <= reach)?.id ?? null
  );
}

/**
 * A handle dragged to (fx, fy), as fractions of the picture: a line's end follows it; a box's
 * corner or edge moves, and a box dragged inside out turns the right way round again. A turned box
 * keeps its far side where it is on a surface drawn at `out`; a picture's corner keeps its
 * proportions.
 */
export function dragHandle(
  shape: MarkupShape,
  handle: Handle,
  fx: number,
  fy: number,
  out: Size = SQUARE,
): MarkupShape {
  if (shape.kind === "line") {
    if (handle === "start") return { ...shape, x1: fx, y1: fy };
    if (handle === "end") return { ...shape, x2: fx, y2: fy };
    return shape;
  }
  if (!isBox(shape) || handle === "start" || handle === "end") return shape;
  if (angleOf(shape) || shape.kind === "image") return dragTurned(shape, handle, fx, fy, out);
  let [left, top, right, bottom] = [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
  if (handle.includes("w")) left = fx;
  if (handle.includes("e")) right = fx;
  if (handle.includes("n")) top = fy;
  if (handle.includes("s")) bottom = fy;
  const box = boxFrom(left, top, right, bottom);
  const least = perUnit(out);
  return {
    ...shape,
    ...box,
    w: Math.max(box.w, MIN_SPAN * least.x),
    h: Math.max(box.h, MIN_SPAN * least.y),
  };
}

function dragTurned(
  shape: BoxMark,
  handle: Handle,
  fx: number,
  fy: number,
  out: Size,
): MarkupShape {
  const turn = angleOf(shape);
  const b = shapeBounds(shape, out);
  const middle = middleOf(shape, out);
  const [px, py] = turnPoint([fx * out.width, fy * out.height], middle, -turn);
  let [left, top, right, bottom] = [b.x, b.y, b.x + b.w, b.y + b.h];
  if (handle.includes("w")) left = px;
  if (handle.includes("e")) right = px;
  if (handle.includes("n")) top = py;
  if (handle.includes("s")) bottom = py;
  const least = MIN_SPAN * (out.unit ?? Math.max(out.width, out.height));
  if (shape.kind === "image" && handle.length === 2) {
    const scale = Math.max(
      Math.abs(right - left) / Math.max(b.w, 1e-6),
      Math.abs(bottom - top) / Math.max(b.h, 1e-6),
      least / Math.max(Math.min(b.w, b.h), 1e-6),
    );
    if (handle.includes("w")) left = right - b.w * scale;
    else right = left + b.w * scale;
    if (handle.includes("n")) top = bottom - b.h * scale;
    else bottom = top + b.h * scale;
  }
  const box = boxFrom(left, top, right, bottom);
  const w = Math.max(box.w, least);
  const h = Math.max(box.h, least);
  // The box grows about a new middle, which the turn then carries round the old one.
  const [cx, cy] = turnPoint([box.x + box.w / 2, box.y + box.h / 2], middle, turn);
  return {
    ...shape,
    x: (cx - w / 2) / out.width,
    y: (cy - h / 2) / out.height,
    w: w / out.width,
    h: h / out.height,
  };
}

// ── Connection points ──────────────────────────────────────────────────────────────────────

/** Where each side's connection point is looked for from: the middle of that side of the box. */
const SIDE_MIDDLES: Record<MarkupSite, Point> = {
  n: [50, 0],
  e: [100, 50],
  s: [50, 100],
  w: [0, 50],
};
const siteCache = new Map<string, Record<MarkupSite, Point>>();
let probe: CanvasRenderingContext2D | null | undefined;

/**
 * A gallery shape's connection points in its 100 × 100 box: where its outline crosses the line
 * from the box's middle to the middle of each side, so a line meets a triangle on its slope and a
 * cloud on its billow. An open outline (a bracket), or a page without a canvas, uses the box's
 * sides.
 */
export function shapeSites(id: string): Record<MarkupSite, Point> {
  const cached = siteCache.get(id);
  if (cached) return cached;
  const def = shapeDef(id);
  if (probe === undefined)
    probe =
      typeof Path2D === "undefined" || typeof document === "undefined"
        ? null
        : document.createElement("canvas").getContext("2d");
  const sites = { ...SIDE_MIDDLES };
  if (probe && !def.open) {
    const path = new Path2D(def.d);
    const rule = def.evenOdd ? "evenodd" : "nonzero";
    for (const site of MARKUP_SITES) {
      const [ex, ey] = SIDE_MIDDLES[site];
      // From the side inwards: the first point inside is where the outline is.
      for (let t = 1; t >= 0; t -= 0.005) {
        const x = 50 + (ex - 50) * t;
        const y = 50 + (ey - 50) * t;
        if (probe.isPointInPath(path, x, y, rule)) {
          sites[site] = [r2(x), r2(y)];
          break;
        }
      }
    }
  }
  siteCache.set(id, sites);
  return sites;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A shape's (or a picture's) connection point, as fractions of a surface drawn at `out`. */
export function sitePoint(
  shape: ShapeMark | ImageMark,
  site: MarkupSite,
  out: Size = SQUARE,
): { x: number; y: number } {
  const [u, v] = shape.kind === "image" ? SIDE_MIDDLES[site] : shapeSites(shape.shape)[site];
  const at = { x: shape.x + (u / 100) * shape.w, y: shape.y + (v / 100) * shape.h };
  if (!angleOf(shape)) return at;
  const [x, y] = turnPoint(
    [at.x * out.width, at.y * out.height],
    middleOf(shape, out),
    angleOf(shape),
  );
  return { x: x / out.width, y: y / out.height };
}

/** The side a connection point faces once its shape is turned, to the nearest quarter. */
export function siteFacing(shape: MarkupShape, site: MarkupSite): MarkupSite {
  const quarters = Math.round(angleOf(shape) / 90);
  const at = MARKUP_SITES.indexOf(site) + quarters;
  return MARKUP_SITES[((at % 4) + 4) % 4]!;
}

/** Every connection point of a shape or a picture, in pixels on a surface drawn at `out`. */
export function sitesOf(
  shape: MarkupShape,
  out: Size,
): { site: MarkupSite; x: number; y: number }[] {
  if (!isJoinable(shape)) return [];
  return MARKUP_SITES.map((site) => {
    const p = sitePoint(shape, site, out);
    return { site, x: p.x * out.width, y: p.y * out.height };
  });
}

/** A connection point near (px, py), within `reach` pixels: the nearest of any shape's. */
export function siteNear(
  shapes: readonly MarkupShape[],
  px: number,
  py: number,
  out: Size,
  reach: number,
): { id: string; site: MarkupSite; x: number; y: number } | null {
  let best: { id: string; site: MarkupSite; x: number; y: number } | null = null;
  let nearest = reach;
  for (const shape of shapes)
    for (const s of sitesOf(shape, out)) {
      const d = Math.hypot(px - s.x, py - s.y);
      if (d <= nearest) {
        nearest = d;
        best = { id: shape.id, site: s.site, x: s.x / out.width, y: s.y / out.height };
      }
    }
  return best;
}

/**
 * Lines held to shapes put back on their connection points, after the shapes moved, were resized,
 * changed or turned, on a surface drawn at `out`. A line whose shape is gone keeps where it was and
 * lets go of it.
 */
export function reconnect(shapes: readonly MarkupShape[], out: Size = SQUARE): MarkupShape[] {
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const held = (end: Line["from"]) => {
    const target = end ? byId.get(end.id) : undefined;
    if (!end || !target || !isJoinable(target)) return null;
    const faces = siteFacing(target, end.site);
    return {
      end: { id: end.id, site: end.site, ...(faces === end.site ? {} : { faces }) },
      at: sitePoint(target, end.site, out),
    };
  };
  return shapes.map((shape) => {
    if (shape.kind !== "line" || (!shape.from && !shape.to)) return shape;
    const from = held(shape.from);
    const to = held(shape.to);
    return {
      ...shape,
      x1: from?.at.x ?? shape.x1,
      y1: from?.at.y ?? shape.y1,
      x2: to?.at.x ?? shape.x2,
      y2: to?.at.y ?? shape.y2,
      from: from?.end,
      to: to?.end,
    };
  });
}

// ── Stacking ───────────────────────────────────────────────────────────────────────────────

export const MARK_ORDERS = ["front", "forward", "backward", "back"] as const;
export type MarkOrder = (typeof MARK_ORDERS)[number];

/** A mark brought to the front, one step forward, one step back, or sent to the back. */
export function reorder(
  shapes: readonly MarkupShape[],
  id: string,
  order: MarkOrder,
): MarkupShape[] {
  const index = shapes.findIndex((s) => s.id === id);
  if (index === -1) return [...shapes];
  const rest = shapes.filter((s) => s.id !== id);
  const target = {
    front: rest.length,
    back: 0,
    forward: Math.min(index + 1, rest.length),
    backward: Math.max(index - 1, 0),
  }[order];
  return [...rest.slice(0, target), shapes[index]!, ...rest.slice(target)];
}

/** A line the other way round: its arrowhead at the other end, its held ends swapped. */
export function reverseLine(shape: MarkupShape): MarkupShape {
  if (shape.kind !== "line") return shape;
  return {
    ...shape,
    x1: shape.x2,
    y1: shape.y2,
    x2: shape.x1,
    y2: shape.y1,
    from: shape.to,
    to: shape.from,
  };
}

// ── Drawing ──────────────────────────────────────────────────────────────────────────────

/** The picture turned and flipped to fill a canvas of `out`. */
function drawBase(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  natural: Size,
  markup: ImageMarkup,
  out: Size,
) {
  const turned = turnedSize(natural, markup.rotation);
  const scale = out.width / turned.width;
  ctx.save();
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((markup.rotation * Math.PI) / 180);
  if (markup.flipX) ctx.scale(-1, 1);
  ctx.drawImage(
    source,
    (-natural.width * scale) / 2,
    (-natural.height * scale) / 2,
    natural.width * scale,
    natural.height * scale,
  );
  ctx.restore();
}

/** Covers a box: solid ink, or coarse blocks too large to read anything back from. */
function drawRedaction(
  ctx: CanvasRenderingContext2D,
  shape: Extract<MarkupShape, { kind: "redact" }>,
  out: Size,
) {
  const x = Math.round(shape.x * out.width);
  const y = Math.round(shape.y * out.height);
  const w = Math.max(1, Math.round(shape.w * out.width));
  const h = Math.max(1, Math.round(shape.h * out.height));
  if (shape.style === "pixelate") {
    const block = Math.max(12, Math.round(Math.min(w, h) / 4), Math.round(strokeUnit(out) * 8));
    const cols = Math.max(1, Math.ceil(w / block));
    const rows = Math.max(1, Math.ceil(h / block));
    const small = ctx.canvas.ownerDocument?.createElement("canvas");
    const sctx = small?.getContext("2d");
    if (small && sctx) {
      small.width = cols;
      small.height = rows;
      sctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, cols, rows);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, cols, rows, x, y, w, h);
      ctx.restore();
      return;
    }
  }
  ctx.fillStyle = MARKUP_HEX.ink;
  ctx.fillRect(x, y, w, h);
}

function drawHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - Math.PI / 7), y - size * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x - size * Math.cos(angle + Math.PI / 7), y - size * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

/** A line among the other marks, with its heads and its words. */
function drawLine(
  ctx: CanvasRenderingContext2D,
  shape: Line,
  out: Size,
  all: readonly MarkupShape[],
) {
  const { d, heads, head } = lineDrawing(shape, out, all);
  if (typeof Path2D !== "undefined") ctx.stroke(new Path2D(d));
  for (const at of heads) drawHead(ctx, at.x, at.y, at.angle, head);
  const { x, y, size, rows } = lineWords(shape, out);
  if (rows.length === 0) return;
  ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = size / 4;
  ctx.strokeStyle = ON_HEX[shape.colour];
  const top = y - ((rows.length - 1) * size * 1.25) / 2;
  rows.forEach((row, i) => {
    ctx.strokeText(row, x, top + i * size * 1.25);
    ctx.fillText(row, x, top + i * size * 1.25);
  });
}

/** Words wrapped to `maxWidth`, keeping the lines someone typed. */
export function wrapLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (current && measure(next) > maxWidth) {
        lines.push(current);
        current = word;
      } else current = next;
    }
    lines.push(current);
  }
  return lines;
}

/** A fill's colour: a see-through tint of the mark's colour, or the colour itself. */
export function fillColour(colour: MarkupColour, fill: MarkupFill): string | null {
  if (fill === "none") return null;
  return fill === "solid" ? MARKUP_HEX[colour] : `${MARKUP_HEX[colour]}2e`;
}

function drawGalleryShape(ctx: CanvasRenderingContext2D, shape: ShapeMark, out: Size) {
  const paths = shapePaths(shape, out);
  if (!paths) return;
  const fill = paths.def.open ? null : fillColour(shape.colour, shape.fill);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(paths.main, paths.def.evenOdd ? "evenodd" : "nonzero");
  }
  ctx.stroke(paths.main);
  if (paths.detail) ctx.stroke(paths.detail);
  const words = shape.text.trim();
  if (!words) return;
  const b = shapeBounds(shape, out);
  const size = textSize(shape, out);
  ctx.save();
  ctx.beginPath();
  ctx.rect(b.x, b.y, b.w, b.h);
  ctx.clip();
  ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = shape.fill === "solid" ? ON_HEX[shape.colour] : MARKUP_HEX[shape.colour];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrapLines(words, Math.max(size, b.w * 0.76), (s) => ctx.measureText(s).width);
  const lineHeight = size * 1.25;
  const top = b.y + b.h / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((text, i) => ctx.fillText(text, b.x + b.w / 2, top + i * lineHeight));
  ctx.restore();
}

/** One mark (not a redaction or a picture) on a picture drawn at `out`, among `all` its marks. */
export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: MarkupShape,
  out: Size,
  all: readonly MarkupShape[] = [],
) {
  const W = out.width;
  const H = out.height;
  const colour = MARKUP_HEX[shape.colour];
  const line = strokeWidth(shape, out);
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.lineWidth = line;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (angleOf(shape)) {
    const [cx, cy] = middleOf(shape, out);
    ctx.translate(cx, cy);
    ctx.rotate((angleOf(shape) * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  switch (shape.kind) {
    case "line":
      drawLine(ctx, shape, out, all);
      break;
    case "shape":
      drawGalleryShape(ctx, shape, out);
      break;
    case "pen": {
      if (shape.highlight) {
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = line * 5;
        ctx.lineCap = "butt";
        ctx.globalCompositeOperation = "multiply";
      }
      ctx.beginPath();
      ctx.moveTo(shape.points[0]! * W, shape.points[1]! * H);
      for (let i = 2; i + 1 < shape.points.length; i += 2)
        ctx.lineTo(shape.points[i]! * W, shape.points[i + 1]! * H);
      if (shape.points.length === 2) ctx.lineTo(shape.points[0]! * W + 0.1, shape.points[1]! * H);
      ctx.stroke();
      break;
    }
    case "text": {
      const size = textSize(shape, out);
      ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textBaseline = "top";
      // A halo in the contrasting colour keeps the words readable on any part of the picture.
      ctx.lineWidth = size / 4;
      ctx.strokeStyle = ON_HEX[shape.colour];
      ctx.strokeText(shape.text, shape.x * W, shape.y * H);
      ctx.fillText(shape.text, shape.x * W, shape.y * H);
      break;
    }
    case "step": {
      const r = stepRadius(shape, out);
      ctx.beginPath();
      ctx.arc(shape.x * W, shape.y * H, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(1, r / 6);
      ctx.strokeStyle = ON_HEX[shape.colour];
      ctx.stroke();
      ctx.fillStyle = ON_HEX[shape.colour];
      ctx.font = `700 ${r * (shape.n > 9 ? 0.95 : 1.15)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(shape.n), shape.x * W, shape.y * H + r * 0.06);
      break;
    }
    // A redaction is laid on the picture first; a drawing's pictures are in its SVG.
    case "redact":
    case "image":
      break;
  }
  ctx.restore();
}

/**
 * The whole picture at `out`: turned and flipped, redactions laid on the picture, then the marks
 * in the order they were drawn.
 */
export function drawPicture(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  natural: Size,
  markup: ImageMarkup,
  out: Size,
) {
  ctx.clearRect(0, 0, out.width, out.height);
  drawBase(ctx, source, natural, markup, out);
  for (const shape of markup.shapes) if (shape.kind === "redact") drawRedaction(ctx, shape, out);
  for (const shape of markup.shapes)
    if (shape.kind !== "redact") drawShape(ctx, shape, out, markup.shapes);
}

/** Whether the markup hides part of the picture for good (its original is then not kept). */
export function hasRedaction(markup: ImageMarkup | null): boolean {
  return Boolean(markup?.shapes.some((s) => s.kind === "redact"));
}

/** Whether the markup changes the picture at all. */
export function changesPicture(markup: ImageMarkup | null): boolean {
  return Boolean(markup && (markup.rotation !== 0 || markup.flipX || markup.shapes.length > 0));
}

// ── Making marks ─────────────────────────────────────────────────────────────────────────

/** How far an arrow key moves or resizes a mark: 1% of the picture, 10% with Shift. */
export const NUDGE = 0.01;
export const NUDGE_FAR = 0.1;

/**
 * Alt + arrow keys: a shape or redaction grows or shrinks on its right and bottom edges; a line
 * moves its end. Pen lines, text and steps keep their size (S/M/L sizes them).
 */
export function resizeShape(shape: MarkupShape, dw: number, dh: number): MarkupShape {
  if (isBox(shape))
    return { ...shape, w: Math.max(MIN_SPAN, shape.w + dw), h: Math.max(MIN_SPAN, shape.h + dh) };
  if (shape.kind === "line")
    return { ...shape, x2: shape.x2 + dw, y2: shape.y2 + dh, to: undefined };
  return shape;
}

/** What a new mark is: a gallery shape and its fill, a line and its ends, or a drawing tool. */
export type MarkSpec =
  | { kind: "shape"; shape: ShapeId; fill: MarkupFill }
  | { kind: "line"; route: LineRoute; heads: LineHeads }
  | { kind: "pen" | "highlight" | "step" }
  | { kind: "redact"; style: "solid" | "pixelate" };

type MarkLook = { id: string; colour: MarkupColour; width: number };

/**
 * A mark placed from the keyboard (Enter with a drawing tool): a sensible size around the middle,
 * each new one stepped down and right so they do not stack exactly.
 */
export function placedShape(
  spec: MarkSpec,
  look: MarkLook,
  shapes: readonly MarkupShape[],
): MarkupShape {
  const o = (shapes.length % 6) * 0.03;
  switch (spec.kind) {
    case "line":
      return {
        kind: "line",
        ...look,
        route: spec.route,
        heads: spec.heads,
        x1: 0.3 + o,
        y1: 0.6 + o,
        x2: 0.55 + o,
        y2: 0.4 + o,
      };
    case "shape":
      return {
        kind: "shape",
        ...look,
        shape: spec.shape,
        fill: spec.fill,
        text: "",
        x: 0.35 + o,
        y: 0.35 + o,
        w: 0.3,
        h: 0.22,
      };
    case "redact":
      return {
        kind: "redact",
        ...look,
        style: spec.style,
        x: 0.35 + o,
        y: 0.4 + o,
        w: 0.3,
        h: 0.08,
      };
    case "pen":
    case "highlight":
      return {
        kind: "pen",
        ...look,
        highlight: spec.kind === "highlight",
        points: [0.35 + o, 0.5 + o, 0.65 + o, 0.5 + o],
      };
    case "step":
      return { kind: "step", ...look, x: 0.5 + o, y: 0.5 + o, n: nextStep(shapes) };
  }
}

/** A line, shape or redaction dragged from `from` to `to`; `square` keeps a shape's sides equal. */
export function draggedShape(
  spec: Extract<MarkSpec, { kind: "shape" | "line" | "redact" }>,
  look: MarkLook,
  from: { x: number; y: number },
  to: { x: number; y: number },
  out: Size,
  square = false,
): MarkupShape {
  if (spec.kind === "line")
    return {
      kind: "line",
      ...look,
      route: spec.route,
      heads: spec.heads,
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
    };
  let { x: tx, y: ty } = to;
  if (square) {
    // Equal sides in pixels, whatever the picture's proportions.
    const side = Math.max(Math.abs(tx - from.x) * out.width, Math.abs(ty - from.y) * out.height);
    tx = from.x + (Math.sign(tx - from.x) || 1) * (side / out.width);
    ty = from.y + (Math.sign(ty - from.y) || 1) * (side / out.height);
  }
  const box = boxFrom(from.x, from.y, tx, ty);
  return spec.kind === "shape"
    ? { kind: "shape", ...look, shape: spec.shape, fill: spec.fill, text: "", ...box }
    : { kind: "redact", ...look, style: spec.style, ...box };
}

/** A copy of a mark, a little down and right; a step copy takes the next number. */
export function duplicateShape(
  shape: MarkupShape,
  id: string,
  shapes: readonly MarkupShape[],
  dx = 0.03,
  dy = 0.03,
): MarkupShape {
  const moved = moveShape({ ...shape, id }, dx, dy);
  return moved.kind === "step" ? { ...moved, n: nextStep(shapes) } : moved;
}
