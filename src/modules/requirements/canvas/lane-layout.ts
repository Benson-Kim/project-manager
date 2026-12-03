import type { CanvasItem, CanvasLink } from "../schemas/canvas";
import { type ClusterBand, type ClusterLayout, layoutClusters } from "./cluster-layout";
import { itemKey } from "./gaps";
import type { Strip } from "./link-layout";
import { laneCards, type SwimLanes } from "./swimlanes";

/** A lane's header is a full-width strip this tall, drawn in the gap above its band. */
export const LANE_HEADER_HEIGHT = 40;
/** The space between the bottom edge of a header and the top of its band. */
export const LANE_HEADER_OFFSET = 16;
/** All a lane's header takes above its band: the strip and the space under it. */
export const LANE_HEADER_BLOCK = LANE_HEADER_HEIGHT + LANE_HEADER_OFFSET;

/** Where the header strip starts: it ends LANE_HEADER_OFFSET above the band. */
export const laneHeaderTop = (band: ClusterBand) => band.top - LANE_HEADER_BLOCK;

/** The header strips of the lanes: the places a link must not run along. */
export const headerStrips = (
  bands: readonly (ClusterBand & { left: number; right: number })[],
): Strip[] =>
  bands.map((band) => ({
    top: laneHeaderTop(band),
    bottom: laneHeaderTop(band) + LANE_HEADER_HEIGHT,
    left: band.left,
    right: band.right,
  }));

/**
 * Each lane in a band of its own, in lane order, with its cards laid out by their links.
 * The cards go in lane by lane because the bands stack in the order their cluster first appears.
 */
export function layoutLanes(
  state: SwimLanes,
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
): ClusterLayout {
  const lanes = laneCards(state, items);
  const clusters = new Map(
    lanes.flatMap(({ lane, items: cards }) =>
      cards.map((card) => [itemKey(card.Kind, card.ItemId), lane.id] as const),
    ),
  );
  return layoutClusters(
    lanes.flatMap(({ items: cards }) => cards),
    links,
    clusters,
  );
}
