import {
  angleOf,
  cleanAngle,
  duplicateShape,
  isJoinable,
  mapPoints,
  middleOf,
  moveShape,
  reorder,
  shapeBounds,
  sitesOf,
  turnPoint,
  type MarkOrder,
  type Size,
} from "./markup";
import type { Rect } from "./line-cuts";
import type { MarkupShape, MarkupSite } from "./schema";
import type { LineHeads, LineRoute } from "./shape-catalogue";

/**
 * Several marks handled as one (ADR-0095): what a pick takes in, then moving, turning, sizing,
 * lining up, spacing, grouping, copying and joining them. Marks are fractions of a surface; `out`
 * is that surface's size in pixels, which turning and lining up need.
 */

type Marks = readonly MarkupShape[];
type Ids = readonly string[];

/** The marks picked, with the rest of each one's group. */
export function withGroups(shapes: Marks, ids: Ids): string[] {
  const groups = new Set(shapes.flatMap((s) => (ids.includes(s.id) && s.group ? [s.group] : [])));
  return shapes
    .filter((s) => ids.includes(s.id) || (s.group !== undefined && groups.has(s.group)))
    .map((s) => s.id);
}

/** The upright box a mark covers once turned, in pixels. */
export function turnedBounds(shape: MarkupShape, out: Size): Rect {
  const b = shapeBounds(shape, out);
  const turn = angleOf(shape);
  if (!turn) return b;
  const middle = middleOf(shape, out);
  const corners = (
    [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ] as [number, number][]
  ).map((p) => turnPoint(p, middle, turn));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The box round all of them, in pixels; null for none. */
export function boundsOfAll(shapes: Marks, out: Size): Rect | null {
  if (shapes.length === 0) return null;
  const boxes = shapes.map((s) => turnedBounds(s, out));
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

const change = (shapes: Marks, ids: Ids, f: (s: MarkupShape) => MarkupShape): MarkupShape[] =>
  shapes.map((s) => (ids.includes(s.id) ? f(s) : s));

/** Marks moved by (dx, dy) as fractions. A line moved on its own lets go; in company it holds on. */
export function moveMarks(shapes: Marks, ids: Ids, dx: number, dy: number): MarkupShape[] {
  return change(shapes, ids, (s) =>
    ids.length === 1 ? moveShape(s, dx, dy) : mapPoints(s, ([x, y]) => [x + dx, y + dy]),
  );
}

/** Marks turned about the middle of the box round them, each keeping its own outline. */
export function turnMarks(shapes: Marks, ids: Ids, degrees: number, out: Size): MarkupShape[] {
  const picked = shapes.filter((s) => ids.includes(s.id));
  const box = boundsOfAll(picked, out);
  if (!box) return [...shapes];
  const about: [number, number] =
    picked.length === 1 ? middleOf(picked[0]!, out) : [box.x + box.w / 2, box.y + box.h / 2];
  const round = ([x, y]: [number, number]): [number, number] => {
    const [px, py] = turnPoint([x * out.width, y * out.height], about, degrees);
    return [px / out.width, py / out.height];
  };
  return change(shapes, ids, (s) => {
    if (s.kind === "line" || s.kind === "pen") return mapPoints(s, round);
    // Its middle goes round; the mark then turns about it.
    const from = middleOf(s, out);
    const to = turnPoint(from, about, degrees);
    const dx = (to[0] - from[0]) / out.width;
    const dy = (to[1] - from[1]) / out.height;
    const moved = mapPoints(s, ([x, y]) => [x + dx, y + dy]);
    return s.kind === "step" || s.kind === "redact"
      ? moved
      : ({ ...moved, angle: cleanAngle(angleOf(s) + degrees) } as MarkupShape);
  });
}

export const GROUP_HANDLES = ["nw", "ne", "se", "sw"] as const;
export type GroupHandle = (typeof GROUP_HANDLES)[number];

/** Marks made bigger or smaller together, in proportion, from the corner facing the one held. */
export function sizeMarks(
  shapes: Marks,
  ids: Ids,
  handle: GroupHandle,
  px: number,
  py: number,
  out: Size,
): MarkupShape[] {
  const box = boundsOfAll(
    shapes.filter((s) => ids.includes(s.id)),
    out,
  );
  if (!box) return [...shapes];
  const fx = handle.includes("w") ? box.x + box.w : box.x;
  const fy = handle.includes("n") ? box.y + box.h : box.y;
  const across = Math.hypot(box.w, box.h) || 1;
  // How far along the diagonal the pointer is, never through the far corner.
  const dirX = handle.includes("w") ? -box.w : box.w;
  const dirY = handle.includes("n") ? -box.h : box.h;
  const k = Math.max(0.05, 20 / across, ((px - fx) * dirX + (py - fy) * dirY) / (across * across));
  return change(shapes, ids, (s) =>
    mapPoints(s, ([x, y]) => [
      (fx + (x * out.width - fx) * k) / out.width,
      (fy + (y * out.height - fy) * k) / out.height,
    ]),
  );
}

// ── Lining up and spacing ──────────────────────────────────────────────────────────────────

export const ALIGNMENTS = ["left", "centre", "right", "top", "middle", "bottom"] as const;
export type Alignment = (typeof ALIGNMENTS)[number];

/** A line held at both ends goes where its shapes go, so lining up leaves it out. */
const follows = (s: MarkupShape) => s.kind === "line" && Boolean(s.from && s.to);

/** What lining up moves as one: each group, and each mark in none. */
export function unitsOf(shapes: Marks, ids: Ids): string[][] {
  const units = new Map<string, string[]>();
  for (const s of shapes) {
    if (!ids.includes(s.id) || (!s.group && follows(s))) continue;
    const key = s.group ? `g ${s.group}` : `m ${s.id}`;
    units.set(key, [...(units.get(key) ?? []), s.id]);
  }
  return [...units.values()];
}

const boxOf = (shapes: Marks, unit: Ids, out: Size) =>
  boundsOfAll(
    shapes.filter((s) => unit.includes(s.id)),
    out,
  )!;

const shift = (shapes: Marks, unit: Ids, dx: number, dy: number, out: Size) =>
  change(shapes, unit, (s) => mapPoints(s, ([x, y]) => [x + dx / out.width, y + dy / out.height]));

/** Marks lined up on one side, or the middle, of the box round them; one alone, on the surface. */
export function alignMarks(shapes: Marks, ids: Ids, how: Alignment, out: Size): MarkupShape[] {
  const units = unitsOf(shapes, ids);
  if (units.length === 0) return [...shapes];
  const frame =
    units.length === 1
      ? { x: 0, y: 0, w: out.width, h: out.height }
      : boxOf(shapes, units.flat(), out);
  return units.reduce<MarkupShape[]>(
    (all, unit) => {
      const b = boxOf(all, unit, out);
      const to: Record<Alignment, [number, number]> = {
        left: [frame.x - b.x, 0],
        centre: [frame.x + frame.w / 2 - b.x - b.w / 2, 0],
        right: [frame.x + frame.w - b.x - b.w, 0],
        top: [0, frame.y - b.y],
        middle: [0, frame.y + frame.h / 2 - b.y - b.h / 2],
        bottom: [0, frame.y + frame.h - b.y - b.h],
      };
      return shift(all, unit, ...to[how], out);
    },
    [...shapes],
  );
}

/** Three or more marks given equal gaps, the outermost two staying put. */
export function spaceMarks(
  shapes: Marks,
  ids: Ids,
  axis: "across" | "down",
  out: Size,
): MarkupShape[] {
  const start = (b: Rect) => (axis === "across" ? b.x : b.y);
  const size = (b: Rect) => (axis === "across" ? b.w : b.h);
  const units = unitsOf(shapes, ids)
    .map((unit) => ({ unit, box: boxOf(shapes, unit, out) }))
    .sort((a, b) => start(a.box) + size(a.box) / 2 - (start(b.box) + size(b.box) / 2));
  if (units.length < 3) return [...shapes];
  const first = units[0]!.box;
  const last = units.at(-1)!.box;
  const room = start(last) + size(last) - start(first);
  const gap = (room - units.reduce((sum, u) => sum + size(u.box), 0)) / (units.length - 1);
  let at = start(first);
  return units.reduce<MarkupShape[]>(
    (all, { unit, box }) => {
      const by = at - start(box);
      at += size(box) + gap;
      return axis === "across" ? shift(all, unit, by, 0, out) : shift(all, unit, 0, by, out);
    },
    [...shapes],
  );
}

// ── Groups, copies, order ──────────────────────────────────────────────────────────────────

/** Marks made one group, taking in any groups they were in. */
export function groupMarks(shapes: Marks, ids: Ids, group: string): MarkupShape[] {
  return change(shapes, ids, (s) => ({ ...s, group }));
}

export function ungroupMarks(shapes: Marks, ids: Ids): MarkupShape[] {
  return change(shapes, ids, (s) => ({ ...s, group: undefined }));
}

/** Whether they are all one group already. */
export const isOneGroup = (marks: Marks): boolean =>
  marks.length > 1 &&
  marks[0]!.group !== undefined &&
  marks.every((s) => s.group === marks[0]!.group);

/**
 * Copies of marks, a step of (dx, dy) away: groups stay groups of their own, and a line held to a
 * shape copied with it is held to the copy.
 */
export function copyMarks(
  marks: Marks,
  newId: () => string,
  all: Marks,
  dx = 0.03,
  dy = 0.03,
): MarkupShape[] {
  const ids = new Map(marks.map((s) => [s.id, newId()]));
  const groups = new Map<string, string>();
  const copies: MarkupShape[] = [];
  for (const s of marks) {
    if (s.group && !groups.has(s.group)) groups.set(s.group, newId());
    const copy = duplicateShape(s, ids.get(s.id)!, [...all, ...copies], dx, dy);
    const end = (held: { id: string; site: MarkupSite } | undefined) =>
      held && ids.has(held.id) ? { ...held, id: ids.get(held.id)! } : undefined;
    copies.push({
      ...copy,
      ...(s.group ? { group: groups.get(s.group) } : {}),
      ...(s.kind === "line" ? { from: end(s.from), to: end(s.to) } : {}),
    } as MarkupShape);
  }
  return copies;
}

/** Marks restacked together, keeping their order among themselves. */
export function reorderMarks(shapes: Marks, ids: Ids, order: MarkOrder): MarkupShape[] {
  if (ids.length === 1) return reorder(shapes, ids[0]!, order);
  const picked = shapes.filter((s) => ids.includes(s.id));
  const rest = shapes.filter((s) => !ids.includes(s.id));
  if (order === "front") return [...rest, ...picked];
  if (order === "back") return [...picked, ...rest];
  const at = shapes.findIndex((s) => ids.includes(s.id));
  const last = shapes.findLastIndex((s) => ids.includes(s.id));
  const below =
    order === "backward"
      ? Math.max(0, at - 1)
      : Math.min(rest.length, last + 1 - picked.length + 1);
  return [...rest.slice(0, below), ...picked, ...rest.slice(below)];
}

// ── Joining ────────────────────────────────────────────────────────────────────────────────

/** The two shapes a line could join, when exactly two are picked. */
export function joinablePair(marks: Marks): [MarkupShape, MarkupShape] | null {
  const ends = marks.filter(isJoinable);
  return ends.length === 2 && marks.length === 2 ? [ends[0]!, ends[1]!] : null;
}

/** A line from one shape to another, held at the connection points that face each other. */
export function joinMarks(
  from: MarkupShape,
  to: MarkupShape,
  look: { id: string; colour: MarkupShape["colour"]; width: number },
  line: { route: LineRoute; heads: LineHeads },
  out: Size,
): MarkupShape | null {
  let best: { from: MarkupSite; to: MarkupSite; length: number; at: number[] } | null = null;
  const a = middleOf(from, out);
  const b = middleOf(to, out);
  for (const s of sitesOf(from, out))
    for (const e of sitesOf(to, out)) {
      // Going out one side and in another through the shapes themselves reads badly.
      const out1 = (s.x - a[0]) * (b[0] - a[0]) + (s.y - a[1]) * (b[1] - a[1]) < 0;
      const out2 = (e.x - b[0]) * (a[0] - b[0]) + (e.y - b[1]) * (a[1] - b[1]) < 0;
      const length = Math.hypot(e.x - s.x, e.y - s.y) + (out1 ? 1e6 : 0) + (out2 ? 1e6 : 0);
      if (!best || length < best.length)
        best = { from: s.site, to: e.site, length, at: [s.x, s.y, e.x, e.y] };
    }
  if (!best) return null;
  const [x1, y1, x2, y2] = best.at as [number, number, number, number];
  return {
    kind: "line",
    ...look,
    ...line,
    x1: x1 / out.width,
    y1: y1 / out.height,
    x2: x2 / out.width,
    y2: y2 / out.height,
    from: { id: from.id, site: best.from },
    to: { id: to.id, site: best.to },
  };
}
