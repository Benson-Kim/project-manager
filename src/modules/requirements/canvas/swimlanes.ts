import { messages } from "@/lib/messages";
import type { CanvasItem, CanvasLink } from "../schemas/canvas";
import { itemKey } from "./gaps";

export const LANE_NAME_MAX = 120;

/**
 * The lane shared by every card that links to nothing on the canvas. Its id is never issued to a
 * group, so the model can find it again when another card with no links turns up.
 */
export const UNLINKED_LANE = "unlinked";

export interface Lane {
  id: string;
  name: string;
}

/** Which lane each card is in, and the lanes in reading order. Stored, so it only changes on purpose. */
export interface SwimLanes {
  lanes: readonly Lane[];
  assignment: Readonly<Record<string, string>>;
  /** How many lane ids have been handed out, so a dropped lane's id is never used again. */
  issued: number;
}

export interface LaneCards {
  lane: Lane;
  items: CanvasItem[];
}

export const NO_LANES: SwimLanes = { lanes: [], assignment: {}, issued: 0 };

/** Equal for two documents that store the same lanes, however their keys are ordered. */
export const lanesKey = (state: SwimLanes | null) =>
  state &&
  JSON.stringify([
    state.lanes.map((lane) => [lane.id, lane.name.trim()]),
    Object.entries(state.assignment).sort(([a], [b]) => a.localeCompare(b)),
    state.issued,
  ]);

const keyOf = (item: CanvasItem) => itemKey(item.Kind, item.ItemId);

const byRef = (a: CanvasItem, b: CanvasItem) =>
  a.Ref.localeCompare(b.Ref, undefined, { numeric: true });

const nameFrom = (item: CanvasItem) => `${item.Ref} ${item.Title}`.trim().slice(0, LANE_NAME_MAX);

const unlinkedLane = (): Lane => ({
  id: UNLINKED_LANE,
  name: messages.requirements.canvas.swimLanes.unlinked,
});

const linkEnds = (link: CanvasLink): [string, string] => [
  itemKey(link.UpstreamKind, link.UpstreamId),
  itemKey("Requirement", link.DownstreamId),
];

/** The links that put two requirements in one lane: the one place that decides what "linked" means. */
function joiningLinks(keys: ReadonlySet<string>, links: readonly CanvasLink[]) {
  return links.map(linkEnds).filter(([up, down]) => up !== down && keys.has(up) && keys.has(down));
}

/**
 * The requirements a card sits beside: the ones it links to or from. A WBS item is never anybody's
 * neighbour, so it can follow a requirement into its lane without drawing lanes together.
 */
function neighbours(key: string, links: readonly CanvasLink[]): string[] {
  return links
    .flatMap((link) => {
      const [up, down] = linkEnds(link);
      if (up === key) return [down];
      return down === key && link.UpstreamKind === "Requirement" ? [up] : [];
    })
    .filter((other) => other !== key);
}

function components(items: readonly CanvasItem[], links: readonly CanvasLink[]): CanvasItem[][] {
  const parent = new Map(items.map((item) => [keyOf(item), keyOf(item)]));
  const root = (key: string): string => {
    const next = parent.get(key) ?? key;
    if (next === key) return key;
    const top = root(next);
    parent.set(key, top);
    return top;
  };
  for (const [up, down] of joiningLinks(new Set(parent.keys()), links)) {
    parent.set(root(up), root(down));
  }
  const groups = new Map<string, CanvasItem[]>();
  for (const item of items) {
    const top = root(keyOf(item));
    groups.set(top, [...(groups.get(top) ?? []), item]);
  }
  return [...groups.values()];
}

/**
 * Linked requirements share a group. A WBS item joins the group of the lowest-ref requirement it
 * links to, or has a group of its own: it links to many requirements, and letting it join groups
 * would collapse nearly every card into one lane.
 */
function groupsOf(items: readonly CanvasItem[], links: readonly CanvasLink[]): CanvasItem[][] {
  const requirements = items.filter((item) => item.Kind === "Requirement");
  const groups = components(requirements, links);
  const groupOf = new Map(
    groups.flatMap((group) => group.map((card) => [keyOf(card), group] as const)),
  );
  const inRefOrder = [...requirements].sort(byRef);
  for (const wbs of items.filter((item) => item.Kind === "Wbs")) {
    const near = new Set(neighbours(keyOf(wbs), links));
    const anchor = inRefOrder.find((card) => near.has(keyOf(card)));
    const home = anchor ? groupOf.get(keyOf(anchor)) : undefined;
    if (home) home.push(wbs);
    else groups.push([wbs]);
  }
  return groups;
}

const headOf = (cards: readonly CanvasItem[]): CanvasItem => {
  const sorted = [...cards].sort(byRef);
  return sorted.find((card) => card.Kind === "Wbs") ?? sorted[0];
};

const withoutEmptyLanes = (state: SwimLanes): SwimLanes => {
  const used = new Set(Object.values(state.assignment));
  return { ...state, lanes: state.lanes.filter((lane) => used.has(lane.id)) };
};

const laneSize = (state: SwimLanes, laneId: string) =>
  Object.values(state.assignment).filter((id) => id === laneId).length;

/**
 * One lane for every group of cards that link to each other, then a last lane holding every card
 * that links to nothing. Lanes holding a WBS item come first; each is named after that item, else
 * its lowest ref.
 */
export function computeLanes(
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
): SwimLanes {
  const groups = groupsOf(
    items.filter((item) => item.OnCanvas),
    links,
  ).map((cards) => ({ cards, head: headOf(cards) }));
  const joined = groups
    .filter(({ cards }) => cards.length > 1)
    .sort(
      (a, b) =>
        Number(a.head.Kind !== "Wbs") - Number(b.head.Kind !== "Wbs") || byRef(a.head, b.head),
    );
  const alone = groups.flatMap(({ cards }) => (cards.length > 1 ? [] : cards)).sort(byRef);
  const lanes: Lane[] = [];
  const assignment: Record<string, string> = {};
  joined.forEach(({ cards, head }, index) => {
    const id = `lane-${index + 1}`;
    lanes.push({ id, name: nameFrom(head) });
    for (const card of cards) assignment[keyOf(card)] = id;
  });
  if (alone.length > 0) {
    lanes.push(unlinkedLane());
    for (const card of alone) assignment[keyOf(card)] = UNLINKED_LANE;
  }
  return { lanes, assignment, issued: lanes.length };
}

export function moveCard(state: SwimLanes, key: string, laneId: string): SwimLanes {
  const current = state.assignment[key];
  if (current === undefined || current === laneId) return state;
  if (!state.lanes.some((lane) => lane.id === laneId)) return state;
  return withoutEmptyLanes({ ...state, assignment: { ...state.assignment, [key]: laneId } });
}

/** Takes a card out of its lane into a new one of its own; a card that is already alone stays put. */
export function startLane(state: SwimLanes, item: CanvasItem): SwimLanes {
  const key = keyOf(item);
  const current = state.assignment[key];
  if (current === undefined || laneSize(state, current) === 1) return state;
  const issued = state.issued + 1;
  const id = `lane-${issued}`;
  return withoutEmptyLanes({
    lanes: [...state.lanes, { id, name: nameFrom(item) }],
    assignment: { ...state.assignment, [key]: id },
    issued,
  });
}

export function renameLane(state: SwimLanes, laneId: string, name: string): SwimLanes {
  const next = name.trim().slice(0, LANE_NAME_MAX);
  if (!next || !state.lanes.some((lane) => lane.id === laneId)) return state;
  return {
    ...state,
    lanes: state.lanes.map((lane) => (lane.id === laneId ? { ...lane, name: next } : lane)),
  };
}

/**
 * A card that arrives joins the lane of a requirement it is linked to; with none it goes to the
 * lane the cards that link to nothing share, opening it when this is the first of them.
 */
export function addCard(state: SwimLanes, item: CanvasItem, links: readonly CanvasLink[]) {
  const key = keyOf(item);
  if (state.assignment[key] !== undefined) return state;
  const joined = neighbours(key, links)
    .map((other) => state.assignment[other])
    .find((id) => id !== undefined);
  if (joined !== undefined) {
    return { ...state, assignment: { ...state.assignment, [key]: joined } };
  }
  const assignment = { ...state.assignment, [key]: UNLINKED_LANE };
  if (state.lanes.some((lane) => lane.id === UNLINKED_LANE)) return { ...state, assignment };
  return { lanes: [...state.lanes, unlinkedLane()], assignment, issued: state.issued + 1 };
}

export function removeCard(state: SwimLanes, key: string): SwimLanes {
  if (state.assignment[key] === undefined) return state;
  const assignment = { ...state.assignment };
  delete assignment[key];
  return withoutEmptyLanes({ ...state, assignment });
}

/** Brings stored lanes in line with what is on the canvas now, leaving every other card where it is. */
export function reconcile(
  state: SwimLanes,
  items: readonly CanvasItem[],
  links: readonly CanvasLink[],
): SwimLanes {
  const placed = items.filter((item) => item.OnCanvas);
  const present = new Set(placed.map(keyOf));
  let next = Object.keys(state.assignment)
    .filter((key) => !present.has(key))
    .reduce(removeCard, state);
  for (const item of [...placed].sort(byRef)) next = addCard(next, item, links);
  return next;
}

export function laneCards(state: SwimLanes, items: readonly CanvasItem[]): LaneCards[] {
  const byLane = new Map<string, CanvasItem[]>();
  for (const item of items) {
    const id = item.OnCanvas ? state.assignment[keyOf(item)] : undefined;
    if (id !== undefined) byLane.set(id, [...(byLane.get(id) ?? []), item]);
  }
  return state.lanes.flatMap((lane) => {
    const cards = byLane.get(lane.id);
    return cards ? [{ lane, items: cards }] : [];
  });
}
