import { z } from "zod";
import { connectorStyleSchema, PLAIN_STYLE, type ConnectorStyle } from "@/lib/connector-style";
import { UNDO_LIMIT } from "@/lib/undo-stack";
import {
  cardKeySchema,
  positionSchema,
  swimLanesSchema,
  type CanvasItem,
  type CanvasLink,
} from "../schemas/canvas";
import type { Placement, Placements } from "./board-model";
import { itemKey } from "./gaps";
import { lookOf, type LinkLook } from "./link-layout";
import type { SwimLanes } from "./swimlanes";
import { placementOf, samePlacement, savedLink, type CanvasUndo } from "./undo";

export const HISTORY_VERSION = 1;
export const HISTORY_MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const HISTORY_MAX_CHARS = 200_000;

/** The undo and redo stacks, oldest step first. */
export type Stacks = { undos: readonly CanvasUndo[]; redos: readonly CanvasUndo[] };

/** What the board looks like now: the cards and links the server sent, and the lanes. */
export type Board = {
  items: readonly CanvasItem[];
  links: readonly CanvasLink[];
  lanes: SwimLanes | null;
};

/**
 * What the board looked like when the history was last written: the lanes, where every card a step
 * names sat, and how every link a style step names was drawn. A step is only trusted while the
 * board still shows what it saw.
 */
type Seen = {
  lanes: SwimLanes | null;
  placements: Placements;
  looks: readonly { upKey: string; downId: number; look: LinkLook }[];
};

export type SavedHistory = { undos: CanvasUndo[]; redos: CanvasUndo[]; seen: Seen };

const placementSchema = z.strictObject({
  OnCanvas: z.boolean(),
  X: positionSchema,
  Y: positionSchema,
  IsCollapsed: z.boolean(),
});

const entriesSchema = z.array(z.tuple([cardKeySchema, placementSchema]));
const idSchema = z.int().positive();

const lookSchema = z.strictObject({
  style: connectorStyleSchema,
  branchFromId: idSchema.nullable(),
  branchAt: z.number().nullable(),
});

const stepSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("nodes"), before: entriesSchema }),
  z.strictObject({
    kind: z.literal("lanes"),
    before: entriesSchema,
    lanes: swimLanesSchema.nullable(),
  }),
  z.strictObject({ kind: z.literal("unlink"), upKey: cardKeySchema, downId: idSchema }),
  z.strictObject({ kind: z.literal("relink"), upKey: cardKeySchema, downKey: cardKeySchema }),
  z.strictObject({
    kind: z.literal("style"),
    upKey: cardKeySchema,
    downId: idSchema,
    before: lookSchema,
  }),
]);

const documentSchema = z.strictObject({
  v: z.literal(HISTORY_VERSION),
  savedAt: z.number().int().nonnegative(),
  undos: z.array(stepSchema).max(UNDO_LIMIT),
  redos: z.array(stepSchema).max(UNDO_LIMIT),
  seen: z.strictObject({
    lanes: swimLanesSchema.nullable(),
    placements: entriesSchema,
    looks: z.array(z.strictObject({ upKey: cardKeySchema, downId: idSchema, look: lookSchema })),
  }),
});

type WireStep = z.infer<typeof stepSchema>;

const pick = ({ OnCanvas, X, Y, IsCollapsed }: Placement): Placement => ({
  OnCanvas,
  X,
  Y,
  IsCollapsed,
});

const entries = (placements: Placements) =>
  [...placements].map(([key, placement]) => [key, pick(placement)]);

function wireStep(step: CanvasUndo) {
  switch (step.kind) {
    case "nodes":
      return { kind: step.kind, before: entries(step.before) };
    case "lanes":
      return { kind: step.kind, before: entries(step.before), lanes: step.lanes };
    case "unlink":
      return { kind: step.kind, upKey: step.upKey, downId: step.downId };
    case "relink":
      return { kind: step.kind, upKey: step.upKey, downKey: step.downKey };
    case "style":
      return { kind: step.kind, upKey: step.upKey, downId: step.downId, before: step.before };
  }
}

function stepOf(wire: WireStep): CanvasUndo {
  switch (wire.kind) {
    case "nodes":
      return { kind: wire.kind, before: new Map(wire.before) };
    case "lanes":
      return { kind: wire.kind, before: new Map(wire.before), lanes: wire.lanes };
    case "unlink":
      return { kind: wire.kind, upKey: wire.upKey, downId: wire.downId };
    case "relink":
      return { kind: wire.kind, upKey: wire.upKey, downKey: wire.downKey };
    case "style":
      return { kind: wire.kind, upKey: wire.upKey, downId: wire.downId, before: wire.before };
  }
}

function documentOf(stacks: Stacks, board: Board, now: number) {
  const steps = [...stacks.undos, ...stacks.redos];
  const named = new Set(
    steps.flatMap((step) =>
      step.kind === "nodes" || step.kind === "lanes" ? [...step.before.keys()] : [],
    ),
  );
  const placements = board.items
    .filter((item) => named.has(itemKey(item.Kind, item.ItemId)))
    .map((item) => [itemKey(item.Kind, item.ItemId), placementOf(item)]);
  const looks = new Map<string, { upKey: string; downId: number; look: LinkLook }>();
  for (const step of steps) {
    if (step.kind !== "style") continue;
    const link = savedLink(board.links, step.upKey, step.downId);
    if (link) {
      looks.set(`${step.upKey}|${step.downId}`, {
        upKey: step.upKey,
        downId: step.downId,
        look: lookOf(link),
      });
    }
  }
  return {
    v: HISTORY_VERSION,
    savedAt: now,
    undos: stacks.undos.map(wireStep),
    redos: stacks.redos.map(wireStep),
    seen: { lanes: board.lanes, placements, looks: [...looks.values()] },
  };
}

/**
 * The text to keep for a history, or null when there is nothing worth keeping. At most
 * UNDO_LIMIT steps a stack and HISTORY_MAX_CHARS of text: the oldest steps go first, one stack
 * and then the other, so a step that is too big alone leaves nothing.
 */
export function serializeHistory(stacks: Stacks, board: Board, now: number): string | null {
  let undos = stacks.undos.slice(-UNDO_LIMIT);
  let redos = stacks.redos.slice(-UNDO_LIMIT);
  let fromUndos = true;
  while (undos.length + redos.length > 0) {
    const text = JSON.stringify(documentOf({ undos, redos }, board, now));
    if (text.length <= HISTORY_MAX_CHARS) return text;
    if (undos.length > 0 && (fromUndos || redos.length === 0)) undos = undos.slice(1);
    else redos = redos.slice(1);
    fromUndos = !fromUndos;
  }
  return null;
}

/** A saved history, or null when it is not one this version wrote, in the future, or too old. */
export function readHistory(raw: string, now: number): SavedHistory | null {
  if (raw.length > HISTORY_MAX_CHARS) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = documentSchema.safeParse(json);
  if (!parsed.success) return null;
  const { savedAt, undos, redos, seen } = parsed.data;
  if (savedAt > now || now - savedAt > HISTORY_MAX_AGE_MS) return null;
  return {
    undos: undos.map(stepOf),
    redos: redos.map(stepOf),
    seen: { lanes: seen.lanes, placements: new Map(seen.placements), looks: seen.looks },
  };
}

export function sameLanes(a: SwimLanes | null, b: SwimLanes | null): boolean {
  if (a === null || b === null) return a === b;
  const assigned = Object.keys(a.assignment);
  return (
    a.issued === b.issued &&
    a.lanes.length === b.lanes.length &&
    a.lanes.every((lane, i) => lane.id === b.lanes[i]?.id && lane.name === b.lanes[i]?.name) &&
    assigned.length === Object.keys(b.assignment).length &&
    assigned.every((card) => a.assignment[card] === b.assignment[card])
  );
}

const STYLE_KEYS = Object.keys(PLAIN_STYLE) as (keyof ConnectorStyle)[];

export const sameLook = (a: LinkLook, b: LinkLook) =>
  a.branchFromId === b.branchFromId &&
  a.branchAt === b.branchAt &&
  STYLE_KEYS.every((key) => a.style[key] === b.style[key]);

/**
 * The saved steps that still hold against the board as it is now. A step is kept when everything
 * it names is as the history last saw it; what someone else changed since is not undone over
 * them. Steps are not tested for applying here: a deeper step may only apply once a newer one is
 * undone, and Undo skips what does not apply when it is used.
 */
export function restoreHistory(
  saved: SavedHistory,
  board: Board,
): { undos: CanvasUndo[]; redos: CanvasUndo[] } {
  const { seen } = saved;
  const lanesHold = sameLanes(seen.lanes, board.lanes);
  const now = new Map(
    board.items.map((item) => [itemKey(item.Kind, item.ItemId), placementOf(item)]),
  );

  const holds = (key: string) => {
    const was = seen.placements.get(key);
    const is = now.get(key);
    return was !== undefined && is !== undefined && samePlacement(was, is);
  };
  const held = (before: Placements): Placements =>
    new Map([...before].filter(([key]) => holds(key)));
  const listed = (...keys: string[]) => keys.every((key) => now.has(key));
  const lookHolds = (upKey: string, downId: number) => {
    const link = savedLink(board.links, upKey, downId);
    if (!link) return true;
    const was = seen.looks.find((entry) => entry.upKey === upKey && entry.downId === downId);
    return was !== undefined && sameLook(was.look, lookOf(link));
  };

  const keep = (step: CanvasUndo): CanvasUndo | null => {
    switch (step.kind) {
      case "nodes": {
        const before = held(step.before);
        return before.size > 0 ? { kind: step.kind, before } : null;
      }
      case "lanes":
        return lanesHold ? { ...step, before: held(step.before) } : null;
      case "unlink":
        return listed(step.upKey, itemKey("Requirement", step.downId)) ? step : null;
      case "relink":
        return listed(step.upKey, step.downKey) ? step : null;
      case "style":
        return listed(step.upKey, itemKey("Requirement", step.downId)) &&
          lookHolds(step.upKey, step.downId)
          ? step
          : null;
    }
  };
  const survivors = (steps: readonly CanvasUndo[]) =>
    steps.flatMap((step) => {
      const kept = keep(step);
      return kept ? [kept] : [];
    });

  return { undos: survivors(saved.undos), redos: survivors(saved.redos) };
}
