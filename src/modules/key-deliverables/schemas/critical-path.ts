import type { Wbs } from "./wbs";
import type { WbsLink } from "./wbs-dependencies";
import { EVERY_DAY, shiftWorkingDays, workingDayDiff, type WorkCalendar } from "./work-calendar";

/** One dated item's place in the schedule, in working days on the project's calendar. */
export interface ItemSchedule {
  /** The dates as planned: the plan is the forward pass. */
  earlyStart: Date;
  earlyFinish: Date;
  /** The latest the item may run without moving the plan's finish. */
  lateStart: Date;
  lateFinish: Date;
  /** Working days the item may slip before the plan's finish moves; a summary's is the least of
   *  its own and its sub-items'. Negative when the plan already cannot be met. */
  totalFloatDays: number;
  /** Working days the item may slip before any successor or the item's summary has to move. */
  freeFloatDays: number;
  isNegativeFloat: boolean;
}

export interface ScheduleAnalysis {
  items: ReadonlyMap<number, ItemSchedule>;
  /** The critical path: every item with no total float, and every summary above one. */
  itemIds: ReadonlySet<number>;
  /** Links that alone leave their predecessor on the critical path no float. */
  linkIds: ReadonlySet<number>;
  /** Items with no float against the end of their own key deliverable but some against the plan's
   *  finish: the path that sets a deliverable's end, shown only when asked for. */
  localCriticalIds: ReadonlySet<number>;
  localLinkIds: ReadonlySet<number>;
}

export interface ScheduleOptions {
  /** The project's working calendar; every day works when left out. */
  calendar?: WorkCalendar;
  /** A finish the plan must meet, such as the project's end date. The backward pass starts from
   *  the earlier of it and the plan's own last finish, so an overrun shows as negative float. */
  finishBy?: Date | null;
}

export const EMPTY_SCHEDULE: ScheduleAnalysis = {
  items: new Map(),
  itemIds: new Set(),
  linkIds: new Set(),
  localCriticalIds: new Set(),
  localLinkIds: new Set(),
};

interface Span {
  start: number;
  end: number;
}

/** The dated items and the links between them, with the order a backward pass settles them in. */
interface Network {
  wbs: Wbs;
  spans: ReadonlyMap<number, Span>;
  links: readonly WbsLink[];
  asPredecessor: ReadonlyMap<number, readonly WbsLink[]>;
  order: readonly number[];
}

const DAY_MS = 86_400_000;

/**
 * The critical path method over the plan as it stands. The forward pass is the plan itself: each
 * dated item's early dates are its dates. Two backward passes give each item the latest working
 * day it may end under its links and its summary: one from the plan's finish (or `finishBy` when
 * earlier), which decides total float and the critical path, and one from the end of the key
 * deliverable the item sits in, which finds the path that sets that deliverable's end. A summary's
 * float is the least of its own and its sub-items', so the summaries above a critical item are
 * critical too. A link is critical when it alone leaves its predecessor no float. Days are counted
 * on the project's working calendar. Undated items, and links that touch one, are left out.
 */
export function scheduleAnalysis(
  wbs: Wbs,
  links: readonly WbsLink[],
  options: ScheduleOptions = {},
): ScheduleAnalysis {
  const calendar = options.calendar ?? EVERY_DAY;
  let origin: Date | null = null;
  for (const node of wbs.nodes.values()) {
    if (node.start && node.end && (!origin || node.start < origin)) origin = node.start;
  }
  if (!origin) return EMPTY_SCHEDULE;
  const from = origin;
  // An end counts from the last working day on or before it, a start from the first on or after.
  const index = (date: Date) => workingDayDiff(from, date, calendar);
  const startIndex = (date: Date) => index(new Date(date.getTime() - DAY_MS)) + 1;

  const spans = new Map<number, Span>();
  for (const [id, node] of wbs.nodes) {
    if (!node.start || !node.end) continue;
    const end = index(node.end);
    spans.set(id, { start: Math.min(startIndex(node.start), end), end });
  }
  let finish = -Infinity;
  for (const span of spans.values()) finish = Math.max(finish, span.end);
  if (options.finishBy) finish = Math.min(finish, index(options.finishBy));
  const network = networkOf(wbs, spans, links);

  const toFinish = latestEnds(network, () => finish);
  const deliverableEnd = (id: number) => {
    const top = topLevelOf(wbs, id);
    return top === id ? finish : (spans.get(top)?.end ?? finish);
  };
  const toDeliverable = latestEnds(network, deliverableEnd);

  const totalFloat = summaryFloats(network, toFinish);
  const localFloat = summaryFloats(network, toDeliverable);
  const freeFloat = freeFloats(network, finish);

  const items = new Map<number, ItemSchedule>();
  const itemIds = new Set<number>();
  const localCriticalIds = new Set<number>();
  for (const [id, span] of spans) {
    const node = wbs.nodes.get(id)!;
    const slip = toFinish.get(id)! - span.end;
    const total = totalFloat.get(id)!;
    items.set(id, {
      earlyStart: node.start!,
      earlyFinish: node.end!,
      lateStart: shiftWorkingDays(node.start!, slip, calendar),
      lateFinish: shiftWorkingDays(node.end!, slip, calendar),
      totalFloatDays: total,
      freeFloatDays: Math.min(freeFloat.get(id)!, total),
      isNegativeFloat: total < 0,
    });
    if (total <= 0) itemIds.add(id);
    else if (localFloat.get(id)! <= 0) localCriticalIds.add(id);
  }

  const linkIds = new Set<number>();
  const localLinkIds = new Set<number>();
  for (const link of network.links) {
    const predecessorEnd = spans.get(link.predecessorId)!.end;
    if (itemIds.has(link.successorId) && boundOf(network, toFinish, link) <= predecessorEnd) {
      linkIds.add(link.id);
    } else if (
      (localCriticalIds.has(link.successorId) || itemIds.has(link.successorId)) &&
      boundOf(network, toDeliverable, link) <= predecessorEnd
    ) {
      localLinkIds.add(link.id);
    }
  }
  return { items, itemIds, linkIds, localCriticalIds, localLinkIds };
}

function networkOf(wbs: Wbs, spans: ReadonlyMap<number, Span>, allLinks: readonly WbsLink[]) {
  const links = allLinks.filter((l) => spans.has(l.predecessorId) && spans.has(l.successorId));
  const asPredecessor = new Map<number, WbsLink[]>();
  for (const link of links) {
    const list = asPredecessor.get(link.predecessorId);
    if (list) list.push(link);
    else asPredecessor.set(link.predecessorId, [link]);
  }
  return { wbs, spans, links, asPredecessor, order: dependencyOrder(wbs, spans, links) };
}

/**
 * The latest day each dated item may end, starting every item at its seed and lowering it under
 * its parent and under each link it leads. Acyclic graphs settle in one topological pass; when a
 * cycle exists, each strongly connected component settles in topological order so feasible loops
 * converge cleanly and infeasible cycles stay bounded instead of spiraling to huge negative dates.
 */
function latestEnds(network: Network, seed: (id: number) => number): ReadonlyMap<number, number> {
  const { wbs, spans, links, asPredecessor, order } = network;
  const latest = new Map<number, number>();
  for (const id of spans.keys()) latest.set(id, seed(id));

  for (const id of order) {
    const parentId = wbs.nodes.get(id)!.parentId;
    let allowed = Math.min(
      latest.get(id)!,
      parentId === null ? Infinity : (latest.get(parentId) ?? Infinity),
    );
    for (const link of asPredecessor.get(id) ?? []) {
      allowed = Math.min(allowed, boundOf(network, latest, link));
    }
    latest.set(id, allowed);
  }

  if (order.length === spans.size) return latest;

  const settled = new Set(order);
  const rem = [...spans.keys()].filter((id) => !settled.has(id));
  const remSet = new Set(rem);

  // Build adjacency for remaining nodes: edge first -> then means first's latest constrains then.
  const fwd = new Map<number, number[]>();
  const rev = new Map<number, number[]>();
  const addEdge = (first: number, then: number) => {
    if (!remSet.has(first) || !remSet.has(then)) return;
    let f = fwd.get(first);
    if (!f) {
      f = [];
      fwd.set(first, f);
    }
    f.push(then);
    let r = rev.get(then);
    if (!r) {
      r = [];
      rev.set(then, r);
    }
    r.push(first);
  };
  for (const link of links) addEdge(link.successorId, link.predecessorId);
  for (const id of rem) {
    const parentId = wbs.nodes.get(id)!.parentId;
    if (parentId !== null) addEdge(parentId, id);
  }

  // Iterative Kosaraju SCC so cyclic components are processed in source-to-sink order.
  const visited = new Set<number>();
  const postorder: number[] = [];
  for (const start of rem) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack: Array<{ id: number; idx: number }> = [{ id: start, idx: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const neighbors = fwd.get(top.id);
      if (neighbors && top.idx < neighbors.length) {
        const next = neighbors[top.idx++]!;
        if (!visited.has(next)) {
          visited.add(next);
          stack.push({ id: next, idx: 0 });
        }
      } else {
        stack.pop();
        postorder.push(top.id);
      }
    }
  }

  const assigned = new Set<number>();
  const sccs: number[][] = [];
  for (let i = postorder.length - 1; i >= 0; i -= 1) {
    const root = postorder[i]!;
    if (assigned.has(root)) continue;
    assigned.add(root);
    const comp: number[] = [root];
    const queue = [root];
    for (let qi = 0; qi < queue.length; qi += 1) {
      for (const prev of rev.get(queue[qi]!) ?? []) {
        if (!assigned.has(prev)) {
          assigned.add(prev);
          comp.push(prev);
          queue.push(prev);
        }
      }
    }
    sccs.push(comp);
  }

  for (const comp of sccs) {
    const compSet = new Set(comp);

    // Seed constraints coming from outside this component (parent or already-settled successors).
    for (const id of comp) {
      const parentId = wbs.nodes.get(id)!.parentId;
      let allowed = latest.get(id)!;
      if (parentId !== null && !compSet.has(parentId)) {
        allowed = Math.min(allowed, latest.get(parentId) ?? Infinity);
      }
      for (const link of asPredecessor.get(id) ?? []) {
        if (!compSet.has(link.successorId)) {
          allowed = Math.min(allowed, boundOf(network, latest, link));
        }
      }
      latest.set(id, allowed);
    }

    if (!settleLoop(network, comp, compSet, fwd, latest)) {
      // No day suits every item on the loop, so each counts as a day late rather than centuries.
      for (const id of comp) latest.set(id, spans.get(id)!.end - 1);
    }
  }

  return latest;
}

/**
 * Lowers the latest ends inside one component until none moves, and says whether that is possible.
 * Links shift dates by a fixed number of days, so ends that can all be met settle within one round
 * per item, and items that each last moved because of the next, round in a circle, never settle.
 */
function settleLoop(
  network: Network,
  comp: readonly number[],
  compSet: ReadonlySet<number>,
  affectedBy: ReadonlyMap<number, readonly number[]>,
  latest: Map<number, number>,
): boolean {
  const movedBy = new Map<number, number>();
  let toCheck: Iterable<number> = comp;
  let nextLoopCheck = 1;
  for (let round = 1; round <= comp.length; round += 1) {
    const affected = new Set<number>();
    for (const id of toCheck) {
      let allowed = latest.get(id)!;
      let cause: number | null = null;
      const parentId = network.wbs.nodes.get(id)!.parentId;
      if (parentId !== null && compSet.has(parentId) && latest.get(parentId)! < allowed) {
        allowed = latest.get(parentId)!;
        cause = parentId;
      }
      for (const link of network.asPredecessor.get(id) ?? []) {
        if (!compSet.has(link.successorId)) continue;
        const bound = boundOf(network, latest, link);
        if (bound < allowed) {
          allowed = bound;
          cause = link.successorId;
        }
      }
      if (cause === null) continue;
      latest.set(id, allowed);
      movedBy.set(id, cause);
      for (const next of affectedBy.get(id) ?? []) if (compSet.has(next)) affected.add(next);
    }
    if (affected.size === 0) return true;
    if (round === nextLoopCheck) {
      if (hasCircle(movedBy)) return false;
      nextLoopCheck *= 2;
    }
    toCheck = affected;
  }
  return false;
}

/** Whether following each item to the one that moved it ever comes back round. */
function hasCircle(movedBy: ReadonlyMap<number, number>): boolean {
  const walkOf = new Map<number, number>();
  for (const start of movedBy.keys()) {
    let at: number | undefined = start;
    while (at !== undefined && !walkOf.has(at)) {
      walkOf.set(at, start);
      at = movedBy.get(at);
    }
    if (at !== undefined && walkOf.get(at) === start) return true;
  }
  return false;
}

/** Float against some latest ends, a summary taking the least of its own and its sub-items'. */
function summaryFloats(network: Network, latest: ReadonlyMap<number, number>) {
  const { wbs, spans } = network;
  const floats = new Map<number, number>();
  const visit = (id: number): number => {
    let least = Infinity;
    for (const childId of wbs.nodes.get(id)!.childIds) least = Math.min(least, visit(childId));
    const span = spans.get(id);
    if (span) {
      least = Math.min(least, latest.get(id)! - span.end);
      floats.set(id, least);
    }
    return least;
  };
  for (const id of wbs.rootIds) visit(id);
  return floats;
}

/**
 * The days each item may slip with every successor and its summary kept where they are, top down:
 * an item may end as late as its links allow against the successors' planned dates and as late as
 * its summary may end; a top-level item as late as the plan's finish.
 */
function freeFloats(network: Network, finish: number) {
  const { wbs, spans, asPredecessor } = network;
  const planned = new Map([...spans].map(([id, span]) => [id, span.end]));
  const floats = new Map<number, number>();
  const visit = (id: number, summaryAllows: number) => {
    let allows = summaryAllows;
    const span = spans.get(id);
    if (span) {
      for (const link of asPredecessor.get(id) ?? []) {
        allows = Math.min(allows, boundOf(network, planned, link));
      }
      floats.set(id, allows - span.end);
    }
    for (const childId of wbs.nodes.get(id)!.childIds) visit(childId, allows);
  };
  for (const id of wbs.rootIds) visit(id, finish);
  return floats;
}

/** The key deliverable an item sits in: its top-level ancestor, or the item itself at the top. */
function topLevelOf(wbs: Wbs, id: number): number {
  let top = id;
  for (let steps = 0; steps < wbs.nodes.size; steps += 1) {
    const parentId = wbs.nodes.get(top)?.parentId ?? null;
    if (parentId === null || !wbs.nodes.has(parentId)) break;
    top = parentId;
  }
  return top;
}

function boundOf(network: Network, latest: ReadonlyMap<number, number>, link: WbsLink): number {
  return latestEndUnder(
    link,
    network.spans.get(link.predecessorId)!,
    network.spans.get(link.successorId)!,
    latest.get(link.successorId)!,
  );
}

/**
 * Dated items ordered so each comes after its link successors and its parent, which lets one pass
 * settle every latest end. Items on a loop of links are left out for the relaxation rounds to settle.
 */
function dependencyOrder(
  wbs: Wbs,
  spans: ReadonlyMap<number, Span>,
  links: readonly WbsLink[],
): number[] {
  const after = new Map<number, number[]>();
  const waiting = new Map<number, number>();
  const settleBefore = (first: number, then: number) => {
    const list = after.get(first);
    if (list) list.push(then);
    else after.set(first, [then]);
    waiting.set(then, (waiting.get(then) ?? 0) + 1);
  };
  for (const link of links) settleBefore(link.successorId, link.predecessorId);
  for (const id of spans.keys()) {
    const parentId = wbs.nodes.get(id)!.parentId;
    if (parentId !== null && spans.has(parentId)) settleBefore(parentId, id);
  }
  const order = [...spans.keys()].filter((id) => !waiting.has(id));
  for (let i = 0; i < order.length; i += 1) {
    for (const next of after.get(order[i]) ?? []) {
      const left = waiting.get(next)! - 1;
      waiting.set(next, left);
      if (left === 0) order.push(next);
    }
  }
  return order;
}

/** The latest day the predecessor may end so this link still lets the successor keep its latest end. */
function latestEndUnder(
  link: WbsLink,
  predecessor: Span,
  successor: Span,
  successorLatestEnd: number,
): number {
  const successorLatestStart = successorLatestEnd - (successor.end - successor.start);
  const predecessorDays = predecessor.end - predecessor.start;
  switch (link.type) {
    case "FS":
      return successorLatestStart - 1 - link.lagDays;
    case "SS":
      return successorLatestStart - link.lagDays + predecessorDays;
    case "FF":
      return successorLatestEnd - link.lagDays;
    case "SF":
      return successorLatestEnd - link.lagDays + predecessorDays;
  }
}
