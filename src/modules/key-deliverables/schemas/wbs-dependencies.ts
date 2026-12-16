import type { Wbs, WbsItem } from "./wbs";
import { buildWbs, descendantIds } from "./wbs";
import { EVERY_DAY, shiftWorkingDays, workingDayDiff, type WorkCalendar } from "./work-calendar";

/**
 * Dependencies between work breakdown items (ADR-0046 decisions 5-10). Pure functions over the
 * rows usp_KeyDeliverable_GanttData returns, mirroring dbo.usp_KeyDeliverable_CascadeDependencies
 * and dbo.usp_KeyDeliverableDependency_Link so the editor can show a link, and everything the
 * link moves, before the server confirms it.
 *
 * The rule in one place: a link says the earliest day its successor may start or finish, and a
 * successor that is earlier than that is pushed forward to it — never pulled back (decision 7).
 * Lags and moves count working days on the project's calendar (every day in Calendar mode), and
 * the earliest day is always a working day, as dbo.ufn_WorkCalendar_AddDays counts them.
 */

/** Must equal CK_KeyDeliverableDependency_Type in db/migrations/044. */
export const DEPENDENCY_TYPES = ["FS", "SS", "FF", "SF"] as const;

export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/** Must equal CK_KeyDeliverableDependency_Lag in db/migrations/044. */
export const LAG_MIN_DAYS = -3650;
export const LAG_MAX_DAYS = 3650;

/** Must equal @MaxRounds in dbo.usp_KeyDeliverable_CascadeDependencies. */
export const MAX_CASCADE_ROUNDS = 50;

/** One link, as the editor holds it: the successor is the row GanttData returned it on. */
export interface WbsLink {
  id: number;
  predecessorId: number;
  successorId: number;
  type: DependencyType;
  lagDays: number;
  rowVer: number;
}

/** The two dates a link reads from an item: rolled up for a parent, its own for a leaf. */
export interface Span {
  start: Date | null;
  end: Date | null;
}

export function isDependencyType(value: string): value is DependencyType {
  return (DEPENDENCY_TYPES as readonly string[]).includes(value);
}

export function isLagInRange(lagDays: number): boolean {
  return Number.isInteger(lagDays) && lagDays >= LAG_MIN_DAYS && lagDays <= LAG_MAX_DAYS;
}

/**
 * The earliest day the link allows its successor, and whether that day is read against the
 * successor's start or its end. Only FS carries the +1: the ends are inclusive, so a successor
 * starting on its predecessor's last day would overlap it. At lag 0 that is the whole difference
 * between FS and SS. The day found is moved on to the first working day on or after it.
 */
function boundary(
  type: DependencyType,
  predecessor: Span,
  lagDays: number,
  calendar: WorkCalendar,
): { earliest: Date | null; against: "start" | "end" } {
  const from = (date: Date | null, days: number) =>
    date ? onOrAfterWorking(shiftWorkingDays(date, days, calendar), calendar) : null;
  switch (type) {
    case "FS":
      return { earliest: from(predecessor.end, 1 + lagDays), against: "start" };
    case "SS":
      return { earliest: from(predecessor.start, lagDays), against: "start" };
    case "FF":
      return { earliest: from(predecessor.end, lagDays), against: "end" };
    case "SF":
      return { earliest: from(predecessor.start, lagDays), against: "end" };
  }
}

const DAY_MS = 86_400_000;

/** The first working day on or after a date: one working day on from the day before it. */
function onOrAfterWorking(date: Date, calendar: WorkCalendar): Date {
  return shiftWorkingDays(new Date(date.getTime() - DAY_MS), 1, calendar);
}

/**
 * Working days the successor must move forward for this link to hold, or 0 when it already does.
 * An undated end makes the link unschedulable, which is 0 days rather than a guess —
 * dbo.usp_KeyDeliverable_CascadeDependencies skips the same rows.
 */
export function requiredShiftDays(
  type: DependencyType,
  predecessor: Span,
  successor: Span,
  lagDays: number,
  calendar: WorkCalendar = EVERY_DAY,
): number {
  if (successor.start === null || successor.end === null) return 0;
  const { earliest, against } = boundary(type, predecessor, lagDays, calendar);
  if (earliest === null) return 0;
  const anchor = against === "start" ? successor.start : successor.end;
  const shift = workingDayDiff(anchor, earliest, calendar);
  return shift > 0 ? shift : 0;
}

/** The link holds where it stands. A violated one is drawn broken until the schedule catches up. */
export function isSatisfied(link: WbsLink, wbs: Wbs, calendar: WorkCalendar = EVERY_DAY): boolean {
  return shiftForLink(link, wbs, calendar) === 0;
}

function shiftForLink(link: WbsLink, wbs: Wbs, calendar: WorkCalendar): number {
  const predecessor = wbs.nodes.get(link.predecessorId);
  const successor = wbs.nodes.get(link.successorId);
  if (!predecessor || !successor) return 0;
  return requiredShiftDays(
    link.type,
    { start: predecessor.start, end: predecessor.end },
    { start: successor.start, end: successor.end },
    link.lagDays,
    calendar,
  );
}

/** Every link that does not hold, for the broken arrows and the toolbar's count. */
export function violatedLinks(
  links: readonly WbsLink[],
  wbs: Wbs,
  calendar: WorkCalendar = EVERY_DAY,
): WbsLink[] {
  return links.filter((link) => !isSatisfied(link, wbs, calendar));
}

export interface CascadeResult {
  items: WbsItem[];
  converged: boolean;
}

/**
 * What dbo.usp_KeyDeliverable_CascadeDependencies does, applied to the rows on screen: push every
 * successor that starts or finishes too early to the earliest day its links allow, roll the parents
 * up by rebuilding the tree, and repeat until nothing moves.
 *
 * A successor with sub-items moves as a whole branch, so a summary keeps its shape and a milestone
 * keeps its one day. When one violated item sits under another, only the upper one moves this
 * round: the branch shift carries the lower one and the next round re-reads where it landed.
 */
export function cascadeScheduleChecked(
  items: readonly WbsItem[],
  links: readonly WbsLink[],
  calendar: WorkCalendar = EVERY_DAY,
): CascadeResult {
  let current = [...items];
  if (links.length === 0) return { items: current, converged: true };

  for (let round = 0; round < MAX_CASCADE_ROUNDS; round += 1) {
    const wbs = buildWbs(current);
    const shifts = new Map<number, number>();
    for (const link of links) {
      const shift = shiftForLink(link, wbs, calendar);
      if (shift > 0)
        shifts.set(link.successorId, Math.max(shifts.get(link.successorId) ?? 0, shift));
    }
    if (shifts.size === 0) return { items: current, converged: true };

    for (const id of [...shifts.keys()]) {
      if (hasAncestorIn(wbs, id, shifts)) shifts.delete(id);
    }

    const byId = new Map<number, number>();
    for (const [id, shift] of shifts) {
      for (const member of [id, ...descendantIds(wbs, id)]) {
        byId.set(member, Math.max(byId.get(member) ?? 0, shift));
      }
    }
    current = current.map((item) => {
      const shift = byId.get(item.id);
      if (shift === undefined || !item.start || !item.end) return item;
      return {
        ...item,
        start: shiftWorkingDays(item.start, shift, calendar),
        end: shiftWorkingDays(item.end, shift, calendar),
      };
    });
  }
  return { items: current, converged: false };
}

export function cascadeSchedule(
  items: readonly WbsItem[],
  links: readonly WbsLink[],
  calendar: WorkCalendar = EVERY_DAY,
): WbsItem[] {
  return cascadeScheduleChecked(items, links, calendar).items;
}

function hasAncestorIn(wbs: Wbs, id: number, set: ReadonlyMap<number, number>): boolean {
  for (
    let up = wbs.nodes.get(id)?.parentId ?? null;
    up !== null;
    up = wbs.nodes.get(up)?.parentId ?? null
  ) {
    if (set.has(up)) return true;
  }
  return false;
}

/**
 * The items the schedule would carry along with a change the person is making, so a drag can name
 * its consequence before it commits (decision 9). `next` is the rows with that change already
 * applied; the answer is every other row the cascade then moves.
 */
export function cascadeEffect(
  next: readonly WbsItem[],
  links: readonly WbsLink[],
  calendar: WorkCalendar = EVERY_DAY,
): number[] {
  const asked = new Map(next.map((i) => [i.id, i]));
  return cascadeSchedule(next, links, calendar)
    .filter((item) => {
      const was = asked.get(item.id);
      return was !== undefined && !sameSpan(item, was);
    })
    .map((item) => item.id);
}

function sameSpan(
  a: { start: Date | null; end: Date | null },
  b: { start: Date | null; end: Date | null },
): boolean {
  return (
    (a.start?.getTime() ?? null) === (b.start?.getTime() ?? null) &&
    (a.end?.getTime() ?? null) === (b.end?.getTime() ?? null)
  );
}

export type LinkRefusal = "self" | "duplicate" | "related" | "cycle";

/**
 * Why dbo.usp_KeyDeliverableDependency_Link would refuse this pair, so the panel can say it
 * before asking. Each of these spans rows, which is why none of them is a constraint and all four
 * are taken under the project lock.
 */
export function linkRefusal(
  wbs: Wbs,
  links: readonly WbsLink[],
  predecessorId: number,
  successorId: number,
): LinkRefusal | null {
  if (predecessorId === successorId) return "self";
  if (links.some((l) => l.predecessorId === predecessorId && l.successorId === successorId)) {
    return "duplicate";
  }
  if (isRelated(wbs, predecessorId, successorId)) return "related";
  if (reachesCoupled(wbs, links, successorId, predecessorId)) return "cycle";
  return null;
}

/** One item is the other's summary or sub-item: a bracket already contains its branch. */
function isRelated(wbs: Wbs, a: number, b: number): boolean {
  return descendantIds(wbs, a).includes(b) || descendantIds(wbs, b).includes(a);
}

/**
 * Coupled WBS + dependency reachability, matching dbo.usp_KeyDeliverableDependency_Link:
 * shifting a successor shifts its descendants (down) and rolls up into its ancestors (up).
 * Siblings are not coupled unless targeted by a dependency, so each frontier node expands
 * strictly UP and strictly DOWN (never up-then-down) before following outgoing dependency edges.
 */
export function reachesCoupled(
  wbs: Wbs,
  links: readonly Pick<WbsLink, "predecessorId" | "successorId">[],
  from: number,
  to: number,
): boolean {
  const outgoing = new Map<number, number[]>();
  for (const link of links) {
    const list = outgoing.get(link.predecessorId);
    if (list) list.push(link.successorId);
    else outgoing.set(link.predecessorId, [link.successorId]);
  }

  const reached = new Set<number>([from]);
  let frontier: number[] = [from];
  while (frontier.length > 0) {
    const lineage = new Set<number>();
    for (const id of frontier) {
      lineage.add(id);
      // Strictly UP to ancestors
      for (
        let up = wbs.nodes.get(id)?.parentId ?? null;
        up !== null && !lineage.has(up);
        up = wbs.nodes.get(up)?.parentId ?? null
      ) {
        lineage.add(up);
      }
      // Strictly DOWN to descendants
      for (const child of descendantIds(wbs, id)) {
        lineage.add(child);
      }
    }
    if (lineage.has(to)) return true;

    const nextFrontier: number[] = [];
    for (const id of lineage) {
      for (const succ of outgoing.get(id) ?? []) {
        if (!reached.has(succ)) {
          reached.add(succ);
          nextFrontier.push(succ);
        }
      }
    }
    frontier = nextFrontier;
  }
  return false;
}

/** Whether the coupled WBS + dependency graph contains any cycle (direct or cross-branch). */
export function hasCoupledCycle(
  wbs: Wbs,
  links: readonly Pick<WbsLink, "predecessorId" | "successorId">[],
): boolean {
  for (const link of links) {
    if (link.predecessorId === link.successorId) return true;
    if (isRelated(wbs, link.predecessorId, link.successorId)) return true;
    if (reachesCoupled(wbs, links, link.successorId, link.predecessorId)) return true;
  }
  return false;
}

export function applyLink(links: readonly WbsLink[], link: WbsLink): WbsLink[] {
  return [...links, link];
}

export function applyRelink(
  links: readonly WbsLink[],
  id: number,
  type: DependencyType,
  lagDays: number,
): WbsLink[] {
  return links.map((l) => (l.id === id ? { ...l, type, lagDays } : l));
}

export function applyUnlink(links: readonly WbsLink[], id: number): WbsLink[] {
  return links.filter((l) => l.id !== id);
}

/** Links of an item, in both directions, for the Dependencies panel. */
export function linksOf(
  links: readonly WbsLink[],
  id: number,
): { predecessors: WbsLink[]; successors: WbsLink[] } {
  return {
    predecessors: links.filter((l) => l.successorId === id),
    successors: links.filter((l) => l.predecessorId === id),
  };
}

/** Links that go when an item's branch goes, at either end (usp_KeyDeliverable_Delete). */
export function linksTouching(wbs: Wbs, links: readonly WbsLink[], id: number): WbsLink[] {
  const branch = new Set([id, ...descendantIds(wbs, id)]);
  return links.filter((l) => branch.has(l.predecessorId) || branch.has(l.successorId));
}
