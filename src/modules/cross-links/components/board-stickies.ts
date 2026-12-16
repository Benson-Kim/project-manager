import { STICKY_MARK_WIDTH, clampPlace, stickySeat } from "@/lib/sticky/palette";
import type { CrossLinkEndpointDto, CrossLinkItem } from "../schemas/cross-link";
import { isWorkspaceScopedModule } from "../schemas/location";
import type { WordPlace } from "./use-word-places";

type PlaceInFrame = Omit<WordPlace, "frame">;

/**
 * Where on this screen a link's end is: beside its record's row or card, in the sheet its record
 * is open in, or on the page itself. Null when the record is not on the screen now, and then the
 * link is not drawn: a note anywhere else would point at the wrong thing. A shape is what a canvas,
 * a chart or a process diagram draws for it, with no row to hold the link.
 */
export type EndHome =
  { at: "row" | "shape"; anchorKey: string } | { at: "record" } | { at: "page" } | null;

export interface ScreenNow {
  mountedAnchorKeys: ReadonlySet<string>;
  /** What the shapes drawn on the screen now stand for (`data-cl-place`). */
  shapeAnchorKeys: ReadonlySet<string>;
  /** The record the address names as open, on a screen that lists records. */
  openRecordId: number | null;
}

export function endHome(
  end: Pick<CrossLinkEndpointDto, "moduleKey" | "entityId" | "anchorKey">,
  now: ScreenNow,
): EndHome {
  const recordId = isWorkspaceScopedModule(end.moduleKey) ? null : end.entityId;
  const anchorKey = end.anchorKey ?? (recordId === null ? null : `row:${recordId}`);
  if (anchorKey === null) return { at: "page" };
  const open = recordId !== null && recordId === now.openRecordId;
  if (open && !end.anchorKey) return { at: "record" };
  if (now.mountedAnchorKeys.has(anchorKey)) return { at: "row", anchorKey };
  if (now.shapeAnchorKeys.has(anchorKey)) return { at: "shape", anchorKey };
  return open ? { at: "record" } : null;
}

/** Names one end's note on the board; a link with both its ends on one screen has two. */
export function crossLinkKey(link: CrossLinkItem): string {
  const { endA, endB } = link;
  const oneScreen =
    endA.moduleKey === endB.moduleKey &&
    (isWorkspaceScopedModule(endA.moduleKey)
      ? endA.entityId === endB.entityId
      : endA.projectId === endB.projectId);
  return oneScreen && link.side === "B" ? `link-${link.crossLinkId}-b` : `link-${link.crossLinkId}`;
}

/**
 * Where a link's note sits on this screen: the place its end was dropped at, or the next free
 * seat for a link made before an end carried one.
 */
export function crossLinkPlace(link: CrossLinkItem, seat: number): { x: number; y: number } {
  const { posX, posY } = link.here;
  return posX === 0 && posY === 0 ? stickySeat(seat) : { x: posX, y: posY };
}

/** How far under the line a note sits until somebody moves it. */
const UNDER_THE_WORDS = 4;

/**
 * Where a link's note and its folded mark sit beside the words the link was made from (ADR-0074
 * §3.7): just under the end of them, or as far from there as the note was dragged. The mark stays
 * at the words wherever the note is.
 */
export function placeByWords(
  link: CrossLinkItem,
  words: PlaceInFrame,
): { x: number; y: number; mark: { x: number; y: number } } {
  const away = link.here.fromWords ?? { x: 0, y: UNDER_THE_WORDS };
  return {
    x: clampPlace(words.x + away.x),
    y: clampPlace(words.bottom + away.y),
    mark: {
      x: clampPlace(words.x),
      y: clampPlace((words.top + words.bottom - STICKY_MARK_WIDTH) / 2),
    },
  };
}

/** How far from the end of its words a note was put down. */
export function offsetFromWords(
  place: { x: number; y: number },
  words: PlaceInFrame,
): { x: number; y: number } {
  return { x: place.x - words.x, y: place.y - words.bottom };
}

const STEP = 16;

/** The first spot at or beside `place` no other note is on: two links can share the same words. */
export function freeSpot<T extends { x: number; y: number }>(
  place: T,
  taken: readonly { x: number; y: number }[],
): T {
  let spot = place;
  while (taken.some((one) => one.x === spot.x && one.y === spot.y))
    spot = { ...spot, x: spot.x + STEP, y: spot.y + STEP };
  return spot;
}
