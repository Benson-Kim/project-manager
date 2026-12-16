import { STICKY_MARK_WIDTH, clampPlace, stickySeat } from "@/lib/sticky/palette";
import type { CrossLinkItem } from "../schemas/cross-link";
import type { WordPlace } from "./use-word-places";

/**
 * The cross-links this screen draws as sticky notes. A link whose end sits in a slot on the page
 * is already marked beside that text, so it is left alone; the rest are notes on the board. A
 * link with both ends on this screen is one note, not two.
 */
export function crossLinksOnBoard(
  links: readonly CrossLinkItem[],
  mountedAnchorKeys: ReadonlySet<string>,
): CrossLinkItem[] {
  const placed: CrossLinkItem[] = [];
  const seen = new Set<number>();
  for (const link of links) {
    const key = link.here.anchorKey;
    if (key && mountedAnchorKeys.has(key)) continue;
    if (seen.has(link.crossLinkId)) continue;
    if (isSameScreenBothEnds(link) && !hasMountedEnd(link, mountedAnchorKeys)) {
      seen.add(link.crossLinkId);
    }
    placed.push(link);
  }
  return placed;
}

function isSameScreenBothEnds(link: CrossLinkItem): boolean {
  return (
    link.endA.moduleKey === link.endB.moduleKey &&
    (link.endA.projectId ?? null) === (link.endB.projectId ?? null) &&
    (link.endA.entityId ?? null) === (link.endB.entityId ?? null)
  );
}

function hasMountedEnd(link: CrossLinkItem, mounted: ReadonlySet<string>): boolean {
  return Boolean(
    (link.endA.anchorKey && mounted.has(link.endA.anchorKey)) ||
    (link.endB.anchorKey && mounted.has(link.endB.anchorKey)),
  );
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
  words: WordPlace,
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
  words: WordPlace,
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
