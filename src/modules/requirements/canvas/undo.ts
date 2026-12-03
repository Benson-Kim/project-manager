import type { CanvasItem, CanvasLink } from "../schemas/canvas";
import type { LinkRule } from "../schemas/link-rules";
import { itemConnection, type Placement, type Placements } from "./board-model";
import { itemKey } from "./gaps";
import { lookOf, type LinkLook } from "./link-layout";
import type { SwimLanes } from "./swimlanes";

/**
 * What takes one board change back: the nodes as they were, the new link gone, the old link back,
 * a link drawn as it was, or the swim lanes as they were with the nodes they moved. `lanes` is the
 * lane state to put back, null for none; `before` may be empty when only the lanes changed.
 */
export type CanvasUndo =
  | { kind: "nodes"; before: Placements }
  | { kind: "lanes"; before: Placements; lanes: SwimLanes | null }
  | { kind: "unlink"; upKey: string; downId: number }
  | { kind: "relink"; upKey: string; downKey: string }
  | { kind: "style"; upKey: string; downId: number; before: LinkLook };

export const placementOf = ({ OnCanvas, X, Y, IsCollapsed }: CanvasItem): Placement => ({
  OnCanvas,
  X,
  Y,
  IsCollapsed,
});

export const samePlacement = (a: Placement, b: Placement) =>
  a.OnCanvas === b.OnCanvas && a.X === b.X && a.Y === b.Y && a.IsCollapsed === b.IsCollapsed;

/** The placements a write replaces, for the nodes it changes; null when it changes none. */
export function nodesBack(items: readonly CanvasItem[], changes: Placements): CanvasUndo | null {
  const before = new Map<string, Placement>();
  for (const item of items) {
    const key = itemKey(item.Kind, item.ItemId);
    const change = changes.get(key);
    const was = placementOf(item);
    if (change && !samePlacement(change, was)) before.set(key, was);
  }
  return before.size > 0 ? { kind: "nodes", before } : null;
}

export const unlinkBack = (link: CanvasLink): CanvasUndo => ({
  kind: "relink",
  upKey: itemKey(link.UpstreamKind, link.UpstreamId),
  downKey: itemKey("Requirement", link.DownstreamId),
});

export const linkBack = (up: CanvasItem, down: CanvasItem): CanvasUndo => ({
  kind: "unlink",
  upKey: itemKey(up.Kind, up.ItemId),
  downId: down.ItemId,
});

export function savedLink(
  links: readonly CanvasLink[],
  upKey: string,
  downId: number,
): CanvasLink | undefined {
  return links.find(
    (link) => itemKey(link.UpstreamKind, link.UpstreamId) === upKey && link.DownstreamId === downId,
  );
}

/** What takes a step back once it is applied, read from the board before it is applied. */
export function stepBack(
  step: CanvasUndo,
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
  rules: readonly LinkRule[],
  lanes: SwimLanes | null = null,
): CanvasUndo | null {
  if (step.kind === "nodes") return nodesBack(items, step.before);
  if (step.kind === "lanes") {
    const moved = nodesBack(items, step.before);
    return { kind: "lanes", before: moved?.kind === "nodes" ? moved.before : new Map(), lanes };
  }
  if (step.kind === "style") {
    const saved = savedLink(links, step.upKey, step.downId);
    return saved ? { ...step, before: lookOf(saved) } : null;
  }
  if (step.kind === "unlink") {
    const saved = savedLink(links, step.upKey, step.downId);
    return saved ? unlinkBack(saved) : null;
  }
  const made = itemConnection(items, links, rules, step.upKey, step.downKey);
  return made ? linkBack(made.up, made.down) : null;
}

/**
 * A step applies while one of its nodes is still listed, or its link can still go or come back. A
 * lanes step always applies: the lanes it puts back do not depend on any one card.
 */
export function undoApplies(
  step: CanvasUndo,
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
  rules: readonly LinkRule[],
): boolean {
  if (step.kind === "lanes") return true;
  if (step.kind === "unlink" || step.kind === "style") {
    return savedLink(links, step.upKey, step.downId) !== undefined;
  }
  if (step.kind === "relink") {
    return itemConnection(items, links, rules, step.upKey, step.downKey) !== null;
  }
  return items.some((item) => step.before.has(itemKey(item.Kind, item.ItemId)));
}
