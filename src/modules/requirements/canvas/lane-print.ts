import type { ClusterBand, ClusterLayout } from "./cluster-layout";
import { LANE_HEADER_BLOCK } from "./lane-layout";
import type { Point } from "./layout";

/** One lane, or the part of a tall lane that goes on this page, as the canvas rows from..to. */
export interface PrintSlice {
  cluster: string | null;
  from: number;
  to: number;
  /** True when an earlier page already holds the top of this lane: draw its header again. */
  continued: boolean;
  /** The printed height: the header block and the rows. */
  height: number;
}

export interface PrintPage {
  slices: PrintSlice[];
  height: number;
}

interface Row {
  from: number;
  to: number;
}

/** Cards at one height are one row: a page never breaks inside a row, so never through a card. */
function rowsOf(band: ClusterBand, points: Iterable<Point>): Row[] {
  const tops = [
    ...new Set([...points].filter((p) => p.y >= band.top && p.y < band.bottom).map((p) => p.y)),
  ].sort((a, b) => a - b);
  if (tops.length === 0) return [{ from: band.top, to: band.bottom }];
  return tops.map((top, index) => ({
    from: index === 0 ? band.top : top,
    to: tops[index + 1] ?? band.bottom,
  }));
}

/**
 * Splits laid-out lanes into pages of at most pageHeight, in lane order. A lane that fits goes on
 * the current page, else on a fresh one; a lane taller than a page continues across pages and
 * breaks only between card rows. A single row taller than a page gets a page of its own.
 */
export function paginateLanes(layout: ClusterLayout, pageHeight: number): PrintPage[] {
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) {
    throw new RangeError("The page height must be a positive number");
  }
  const pages: PrintPage[] = [{ slices: [], height: 0 }];
  let page = pages[0]!;
  const add = (slice: PrintSlice) => {
    page.slices.push(slice);
    page.height += slice.height;
  };
  const room = () => pageHeight - page.height;
  const startPage = () => {
    if (page.slices.length === 0) return;
    page = { slices: [], height: 0 };
    pages.push(page);
  };
  const slice = (cluster: string | null, from: number, to: number, continued: boolean) => ({
    cluster,
    from,
    to,
    continued,
    height: LANE_HEADER_BLOCK + to - from,
  });

  const points = [...layout.points.values()];
  for (const band of layout.bands) {
    const whole = slice(band.cluster, band.top, band.bottom, false);
    if (whole.height > room()) startPage();
    if (whole.height <= pageHeight) {
      add(whole);
      continue;
    }
    const rows = rowsOf(band, points);
    let start = 0;
    while (start < rows.length) {
      let end = start + 1;
      while (end < rows.length && LANE_HEADER_BLOCK + rows[end]!.to - rows[start]!.from <= room()) {
        end += 1;
      }
      add(slice(band.cluster, rows[start]!.from, rows[end - 1]!.to, start > 0));
      start = end;
      if (start < rows.length) startPage();
    }
  }
  return pages.filter((each) => each.slices.length > 0);
}

export interface PrintHeader {
  cluster: string | null;
  top: number;
  continued: boolean;
}

export interface PrintPlacement {
  points: Map<string, Point>;
  headers: PrintHeader[];
  /** The printed board's height: every page is pageHeight tall, so the browser breaks between them. */
  height: number;
}

/**
 * Where every card and lane header goes when the pages are stacked into one tall board: page n starts
 * at n * pageHeight and the slices on it follow one another from the top. A card keeps its x.
 */
export function placeForPrint(
  pages: readonly PrintPage[],
  points: ReadonlyMap<string, Point>,
  pageHeight: number,
): PrintPlacement {
  const placed = new Map<string, Point>();
  const headers: PrintHeader[] = [];
  pages.forEach((page, index) => {
    let cursor = index * pageHeight;
    for (const slice of page.slices) {
      headers.push({ cluster: slice.cluster, top: cursor, continued: slice.continued });
      for (const [key, point] of points) {
        if (point.y >= slice.from && point.y < slice.to && !placed.has(key)) {
          placed.set(key, { x: point.x, y: cursor + LANE_HEADER_BLOCK + point.y - slice.from });
        }
      }
      cursor += slice.height;
    }
  });
  return { points: placed, headers, height: Math.max(pages.length, 1) * pageHeight };
}
