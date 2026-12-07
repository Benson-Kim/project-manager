import { stickySeat } from "@/lib/sticky/palette";
import type { CrossLinkItem } from "../schemas/cross-link";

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
