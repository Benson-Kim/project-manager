import type { CanvasItem } from "../schemas/canvas";
import type { ClusterBand } from "./cluster-layout";
import { itemKey } from "./gaps";
import { LANE_HEADER_BLOCK, LANE_HEADER_OFFSET } from "./lane-layout";
import { NODE_HEIGHT, NODE_WIDTH, type Point } from "./layout";
import { laneCards, type SwimLanes } from "./swimlanes";

/** Room under the lowest card of a lane before the next lane starts. */
export const LANE_PAD = 8;

const NEW_LANE_GAP = LANE_HEADER_BLOCK + LANE_HEADER_OFFSET;
const NEW_CARD_STEP = NODE_WIDTH + 2 * LANE_PAD;

const isPlaced = (card: CanvasItem) => card.X !== null && card.Y !== null;

/** A lane as drawn: `cluster` is the lane id, top and bottom wrap its cards, every lane is as wide as the widest. */
export interface LaneBand extends Omit<ClusterBand, "cluster"> {
  cluster: string;
  name: string;
  left: number;
  right: number;
}

/** Where each lane is now, from where its cards are now. The one source for drawing and for drops. */
export function laneBands(state: SwimLanes, items: readonly CanvasItem[]): LaneBand[] {
  const placed = laneCards(state, items)
    .map(({ lane, items: cards }) => ({
      lane,
      points: cards.flatMap((card) =>
        card.X === null || card.Y === null ? [] : [{ x: card.X, y: card.Y }],
      ),
    }))
    .filter(({ points }) => points.length > 0);
  const xs = placed.flatMap(({ points }) => points.map((point) => point.x));
  const left = Math.min(...xs) - LANE_PAD;
  const right = Math.max(...xs) + NODE_WIDTH + LANE_PAD;
  return placed.map(({ lane, points }) => {
    const ys = points.map((point) => point.y);
    return {
      cluster: lane.id,
      name: lane.name,
      top: Math.min(...ys),
      bottom: Math.max(...ys) + NODE_HEIGHT,
      left,
      right,
    };
  });
}

/**
 * Where cards that came onto the canvas without a place go: beside the cards of their own lane,
 * level with its top, or in a new band under the last lane. Cards that have a place are left alone.
 */
export function placeNewCards(
  state: SwimLanes,
  items: readonly CanvasItem[],
): ReadonlyMap<string, Point> {
  const bands = laneBands(state, items);
  const left = bands.length > 0 ? bands[0].left + LANE_PAD : 0;
  let nextTop =
    bands.length > 0
      ? Math.max(...bands.map((band) => band.bottom)) + NEW_LANE_GAP
      : LANE_HEADER_BLOCK;
  const points = new Map<string, Point>();
  for (const { items: cards } of laneCards(state, items)) {
    const arrivals = cards.filter((card) => !isPlaced(card));
    if (arrivals.length === 0) continue;
    const placed = cards.filter(isPlaced);
    const start =
      placed.length > 0
        ? {
            x: Math.max(...placed.map((card) => card.X ?? 0)) + NEW_CARD_STEP,
            y: Math.min(...placed.map((card) => card.Y ?? 0)),
          }
        : { x: left, y: nextTop };
    if (placed.length === 0) nextTop += NODE_HEIGHT + NEW_LANE_GAP;
    arrivals.forEach((card, index) =>
      points.set(itemKey(card.Kind, card.ItemId), {
        x: start.x + index * NEW_CARD_STEP,
        y: start.y,
      }),
    );
  }
  return points;
}

/**
 * The lanes worth drawing: those still holding one of these cards. A focus hides most cards, and a
 * lane box with nothing left in it says nothing. Geometry is untouched, so drops read the same bands.
 */
export function bandsInView(
  bands: readonly LaneBand[],
  shown: readonly (Point | ({ id: string } & Point))[],
  assignment?: Readonly<Record<string, string>>,
): readonly LaneBand[] {
  const live = new Set(
    shown.map((entry) => {
      if (assignment && "id" in entry) {
        const assigned = assignment[entry.id];
        if (assigned !== undefined) return assigned;
      }
      return laneAt(bands, entry.y);
    }),
  );
  return bands.filter((band) => live.has(band.cluster));
}

/** The lane a card dropped at this height is in, header included; null between lanes. */
export function laneAt(bands: readonly LaneBand[], y: number): string | null {
  const band = bands.find(
    (each) => y >= each.top - LANE_HEADER_BLOCK && y <= each.bottom + LANE_PAD,
  );
  return band?.cluster ?? null;
}
