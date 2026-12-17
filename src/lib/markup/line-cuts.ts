/**
 * Where a line is broken along its way (ADR-0095): hops over the lines it crosses, and the room its
 * words take. Plain geometry on a course of points, in pixels; markup.ts decides what cuts a line.
 */

export type XY = [number, number];

/** How a line gets over another one: a bow, a break, or a square step. */
export const LINE_JUMPS = ["arc", "gap", "square"] as const;
export type LineJump = (typeof LINE_JUMPS)[number];

/** A stretch of the course, by distance from its start, drawn another way. */
export interface LineCut {
  from: number;
  to: number;
  style: LineJump;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const r2 = (value: number) => Math.round(value * 100) / 100;

/** The course's length, and how far along it each point sits. */
export function distances(points: readonly XY[]): number[] {
  const along = [0];
  for (let i = 1; i < points.length; i += 1)
    along.push(
      along[i - 1]! +
        Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]),
    );
  return along;
}

/** The point `at` pixels along the course. */
export function pointAlong(points: readonly XY[], along: readonly number[], at: number): XY {
  for (let i = 1; i < points.length; i += 1) {
    if (at > along[i]! && i < points.length - 1) continue;
    const span = along[i]! - along[i - 1]!;
    const t = span === 0 ? 0 : Math.min(1, Math.max(0, (at - along[i - 1]!) / span));
    const [a, b] = [points[i - 1]!, points[i]!];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return points[0] ?? [0, 0];
}

function boundsOf(points: readonly XY[]) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

/** How far along `points` it crosses `other`; stretches lying on each other are not crossings. */
export function crossings(points: readonly XY[], other: readonly XY[]): number[] {
  const a = boundsOf(points);
  const b = boundsOf(other);
  if (a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top) return [];
  const along = distances(points);
  const found: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [px, py] = points[i - 1]!;
    const rx = points[i]![0] - px;
    const ry = points[i]![1] - py;
    for (let j = 1; j < other.length; j += 1) {
      const [qx, qy] = other[j - 1]!;
      const sx = other[j]![0] - qx;
      const sy = other[j]![1] - qy;
      const cross = rx * sy - ry * sx;
      if (Math.abs(cross) < 1e-6) continue;
      const t = ((qx - px) * sy - (qy - py) * sx) / cross;
      const u = ((qx - px) * ry - (qy - py) * rx) / cross;
      // Half open, so a crossing at a corner counts once.
      if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
      found.push(along[i - 1]! + t * Math.hypot(rx, ry));
    }
  }
  return found.sort((x, y) => x - y);
}

/** The stretches of the course inside a box. */
export function insideRect(points: readonly XY[], box: Rect): { from: number; to: number }[] {
  const along = distances(points);
  const spans: { from: number; to: number }[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [x, y] = points[i - 1]!;
    const dx = points[i]![0] - x;
    const dy = points[i]![1] - y;
    let [enter, leave] = [0, 1];
    for (const [p, q] of [
      [-dx, x - box.x],
      [dx, box.x + box.w - x],
      [-dy, y - box.y],
      [dy, box.y + box.h - y],
    ] as const) {
      if (p === 0) {
        if (q < 0) leave = -1;
      } else if (p < 0) enter = Math.max(enter, q / p);
      else leave = Math.min(leave, q / p);
    }
    if (enter >= leave) continue;
    const span = along[i]! - along[i - 1]!;
    const from = along[i - 1]! + enter * span;
    const to = along[i - 1]! + leave * span;
    const last = spans.at(-1);
    if (last && from - last.to < 0.01) last.to = to;
    else spans.push({ from, to });
  }
  return spans;
}

/** Hops of `reach` pixels to each side of each crossing; ones that would touch become one. */
export function hopsAt(at: readonly number[], reach: number, style: LineJump): LineCut[] {
  const cuts: LineCut[] = [];
  for (const s of at) {
    const last = cuts.at(-1);
    if (last && s - reach <= last.to) last.to = s + reach;
    else cuts.push({ from: s - reach, to: s + reach, style });
  }
  return cuts;
}

/** The course as an SVG path, each cut drawn its own way. `rise` is how high a square step goes. */
export function cutPath(points: readonly XY[], cuts: readonly LineCut[], rise: number): string {
  const along = distances(points);
  const total = along.at(-1) ?? 0;
  const at = (p: XY) => `${r2(p[0])} ${r2(p[1])}`;
  let d = `M${at(points[0]!)}`;
  let here = 0;
  const runTo = (end: number) => {
    for (let i = 1; i < points.length; i += 1)
      if (along[i]! > here && along[i]! < end) d += `L${at(points[i]!)}`;
    d += `L${at(pointAlong(points, along, end))}`;
  };
  for (const cut of [...cuts].sort((a, b) => a.from - b.from)) {
    const from = Math.max(here, cut.from);
    const to = Math.min(total, cut.to);
    if (to <= from) continue;
    if (from > here) runTo(from);
    const a = pointAlong(points, along, from);
    const b = pointAlong(points, along, to);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const chord = Math.hypot(dx, dy);
    // Over the top of the other line, or to its right for one running up and down.
    const over = dx > 0.01 || (Math.abs(dx) <= 0.01 && dy > 0);
    if (cut.style === "gap" || chord < 0.01) d += `M${at(b)}`;
    else if (cut.style === "arc")
      d += `A${r2(chord / 2)} ${r2(chord / 2)} 0 0 ${over ? 1 : 0} ${at(b)}`;
    else {
      const side = over ? 1 : -1;
      const nx = (side * dy * rise) / chord;
      const ny = (-side * dx * rise) / chord;
      d += `L${at([a[0] + nx, a[1] + ny])}L${at([b[0] + nx, b[1] + ny])}L${at(b)}`;
    }
    here = to;
  }
  if (here < total) runTo(total);
  return d;
}
