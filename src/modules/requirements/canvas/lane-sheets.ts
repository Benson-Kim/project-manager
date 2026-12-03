import type { CanvasItem } from "../schemas/canvas";
import { itemKey } from "./gaps";
import { laneBands } from "./lane-bands";
import { paginateLanes, placeForPrint } from "./lane-print";
import type { Point } from "./layout";
import { laneCards, type SwimLanes } from "./swimlanes";

/** The printed page box in CSS pixels: A4 landscape inside its margins. */
export const SHEET_WIDTH = 1040;
export const SHEET_HEIGHT = 712;

export interface SheetCard {
  key: string;
  item: CanvasItem;
  left: number;
  top: number;
}

export interface SheetHeader {
  key: string;
  name: string;
  /** True when an earlier sheet holds the top of this lane. */
  continued: boolean;
  top: number;
}

/** Positions are in canvas units from the sheet's top left; the sheet scales them to fit. */
export interface Sheet {
  cards: SheetCard[];
  headers: SheetHeader[];
}

export interface LaneSheets {
  scale: number;
  /** Every lane band is this wide, in canvas units. */
  width: number;
  sheets: Sheet[];
}

/** Float noise must not push a header that starts a sheet back onto the one before. */
const EPSILON = 1e-6;

/**
 * The lanes cut into printable sheets: a lane that fits a sheet is never split, a taller one carries
 * on over the next with its header drawn again, and no sheet breaks through a card. Null when no
 * lane has a placed card, so the board prints as it is.
 */
export function laneSheets(state: SwimLanes, items: readonly CanvasItem[]): LaneSheets | null {
  const bands = laneBands(state, items);
  const [first] = bands;
  if (!first) return null;
  const left = first.left;
  const width = first.right - left;
  const scale = Math.min(1, SHEET_WIDTH / width);
  const pageHeight = SHEET_HEIGHT / scale;

  const points = new Map<string, Point>();
  const cards = new Map<string, CanvasItem>();
  for (const { items: inLane } of laneCards(state, items)) {
    for (const card of inLane) {
      if (card.X === null || card.Y === null) continue;
      const key = itemKey(card.Kind, card.ItemId);
      points.set(key, { x: card.X, y: card.Y });
      cards.set(key, card);
    }
  }

  const pages = paginateLanes({ points, bands }, pageHeight);
  const placement = placeForPrint(pages, points, pageHeight);
  const sheets: Sheet[] = pages.map(() => ({ cards: [], headers: [] }));
  const indexOf = (y: number) =>
    Math.min(Math.floor(y / pageHeight + EPSILON), Math.max(sheets.length - 1, 0));
  const names = new Map(bands.map((band) => [band.cluster, band.name]));

  for (const [key, point] of placement.points) {
    const item = cards.get(key);
    if (!item) continue;
    const index = indexOf(point.y);
    sheets[index]?.cards.push({
      key,
      item,
      left: point.x - left,
      top: point.y - index * pageHeight,
    });
  }
  placement.headers.forEach((header, order) => {
    const index = indexOf(header.top);
    sheets[index]?.headers.push({
      key: `${header.cluster ?? ""}:${order}`,
      name: (header.cluster !== null ? names.get(header.cluster) : undefined) ?? "",
      continued: header.continued,
      top: header.top - index * pageHeight,
    });
  });
  return { scale, width, sheets };
}
