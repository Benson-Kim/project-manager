import type { CanvasItem, CanvasLink } from "../schemas/canvas";

export interface CanvasGaps {
  missingTest: boolean;
  noDownstream: boolean;
}

export const itemKey = (kind: CanvasItem["Kind"], id: number) => `${kind}:${id}`;

/** What a cross-link to a card on the canvas is kept under, and where its note is drawn. */
export const canvasAnchorKey = (item: Pick<CanvasItem, "Kind" | "ItemId">) =>
  `${item.Kind === "Requirement" ? "requirement" : "wbs"}:${item.ItemId}`;

const NO_GAPS: CanvasGaps = { missingTest: false, noDownstream: false };

/**
 * Gaps per item, from Active links only. A test further down covers everything above it.
 * Gaps inform and never block.
 */
export function canvasGaps(
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
): Map<string, CanvasGaps> {
  const hasDownstream = new Set<string>();
  const above = new Map<string, string[]>();
  for (const link of links) {
    if (link.LinkStatus !== "Active") continue;
    const upstream = itemKey(link.UpstreamKind, link.UpstreamId);
    const downstream = itemKey("Requirement", link.DownstreamId);
    hasDownstream.add(upstream);
    const list = above.get(downstream);
    if (list) list.push(upstream);
    else above.set(downstream, [upstream]);
  }

  const tests = new Set(
    items.filter((item) => item.Type === "TC").map((item) => itemKey(item.Kind, item.ItemId)),
  );
  // Reverse BFS from every test case: O(V + E) and cycle-safe without premature false memoization.
  const covered = new Set<string>(tests);
  const queue = [...tests];
  for (let i = 0; i < queue.length; i += 1) {
    for (const parent of above.get(queue[i]) ?? []) {
      if (!covered.has(parent)) {
        covered.add(parent);
        queue.push(parent);
      }
    }
  }

  return new Map(
    items.map((item) => {
      const key = itemKey(item.Kind, item.ItemId);
      if (tests.has(key)) return [key, NO_GAPS];
      return [key, { missingTest: !covered.has(key), noDownstream: !hasDownstream.has(key) }];
    }),
  );
}
