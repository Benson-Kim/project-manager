"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { firstError } from "@/lib/action-error";
import { followServed } from "@/lib/edit-row-version";
import { errors as errorsMessages } from "@/lib/messages/common";
import { setCanvasLanesAction } from "../../actions";
import type { Placement, Placements } from "../../canvas/board-model";
import { itemKey } from "../../canvas/gaps";
import { laneAt, laneBands, placeNewCards } from "../../canvas/lane-bands";
import { layoutLanes } from "../../canvas/lane-layout";
import { NODE_HEIGHT, type Point } from "../../canvas/layout";
import {
  computeLanes,
  lanesKey,
  moveCard,
  reconcile,
  renameLane,
  startLane,
  type SwimLanes,
} from "../../canvas/swimlanes";
import { nodesBack, type CanvasUndo } from "../../canvas/undo";
import type { CanvasItem, CanvasLink } from "../../schemas/canvas";
import type { Remember } from "./use-canvas-undo";

type Moved = { id: string } & Point;

interface Nodes {
  placeAll: (points: ReadonlyMap<string, Point>) => unknown;
  move: (moves: readonly Moved[], undoable?: boolean) => unknown;
}

const lanesStep = (before: CanvasUndo | null, lanes: SwimLanes | null): CanvasUndo => ({
  kind: "lanes",
  before: before?.kind === "nodes" ? before.before : new Map(),
  lanes,
});

/**
 * The canvas's swim lanes: null while it is the free layout. Changes show at once and save behind,
 * one after another with the version each save returns; lanes changed elsewhere refuse the save. A
 * refused save puts the lanes back unless a later change has already replaced them. Each change
 * leaves one Undo step, with the cards it moved.
 */
export function useSwimLanes(
  canvasId: number,
  rowVer: number,
  initial: SwimLanes | null,
  shown: readonly CanvasItem[],
  links: readonly CanvasLink[],
  remember: Remember,
  nodes: Nodes,
) {
  const { toast } = useToast();
  const [lanes, setLanes] = useState(initial);
  const lanesRef = useRef(initial);
  const [loaded] = useState(() => ({ rowVer, value: lanesKey(initial) }));
  const heldRef = useRef(loaded);
  const servedRef = useRef(loaded);
  const chain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    servedRef.current = { rowVer, value: lanesKey(initial) };
  }, [rowVer, initial]);

  const put = (
    next: SwimLanes | null,
    options?: {
      forget?: () => void;
      rollback?: () => void;
      prepare?: Promise<unknown> | unknown;
    },
  ) => {
    const previous = lanesRef.current;
    lanesRef.current = next;
    setLanes(next);
    const step = async () => {
      if (options?.prepare !== undefined) {
        try {
          const prepared = await Promise.resolve(options.prepare);
          if (prepared === false) {
            options.forget?.();
            if (lanesRef.current === next) {
              lanesRef.current = previous;
              setLanes(previous);
            }
            return;
          }
        } catch {
          options.forget?.();
          if (lanesRef.current === next) {
            lanesRef.current = previous;
            setLanes(previous);
          }
          toast({ variant: "error", title: errorsMessages.INTERNAL });
          return;
        }
      }
      try {
        heldRef.current = followServed(heldRef.current, servedRef.current);
        const result = await setCanvasLanesAction({
          canvasId,
          rowVer: heldRef.current.rowVer,
          lanes: next && {
            lanes: [...next.lanes],
            assignment: { ...next.assignment },
            issued: next.issued,
          },
        });
        if (result.ok) {
          heldRef.current = { rowVer: result.data.rowVer, value: lanesKey(next) };
          notifySaved();
          return;
        }
        toast({ variant: "error", title: firstError(result.error) });
      } catch {
        toast({ variant: "error", title: errorsMessages.INTERNAL });
      }
      options?.forget?.();
      if (lanesRef.current === next) {
        lanesRef.current = previous;
        setLanes(previous);
        options?.rollback?.();
      }
    };
    chain.current = chain.current.then(step, step).catch(() => undefined);
  };

  const enter = () => {
    if (lanesRef.current) return;
    const state = computeLanes(shown, links);
    const layout = layoutLanes(state, shown, links);
    const folded = new Map(
      shown.map((item) => [itemKey(item.Kind, item.ItemId), item.IsCollapsed]),
    );
    const changes: Placements = new Map(
      [...layout.points].map(([id, point]) => [
        id,
        {
          OnCanvas: true,
          X: Math.round(point.x),
          Y: Math.round(point.y),
          IsCollapsed: folded.get(id) ?? false,
        },
      ]),
    );
    const previousPoints = new Map<string, Point>();
    for (const item of shown) {
      const id = itemKey(item.Kind, item.ItemId);
      if (changes.has(id) && item.X !== null && item.Y !== null) {
        previousPoints.set(id, { x: item.X, y: item.Y });
      }
    }
    const forget = remember(lanesStep(nodesBack(shown, changes), null));
    const placed = nodes.placeAll(layout.points);
    put(state, {
      forget,
      prepare: placed,
      rollback: () => {
        if (previousPoints.size > 0) void nodes.placeAll(previousPoints);
      },
    });
  };

  const leave = () => {
    const current = lanesRef.current;
    if (!current) return;
    const forget = remember(lanesStep(null, current));
    put(null, { forget });
  };

  /** Lays the cards out again by their lanes, as one step. */
  const arrange = () => {
    const current = lanesRef.current;
    if (!current) return;
    const layout = layoutLanes(current, shown, links);
    const changes: Placements = new Map(
      [...layout.points].map(([id, point]) => [
        id,
        {
          OnCanvas: true,
          X: Math.round(point.x),
          Y: Math.round(point.y),
          IsCollapsed:
            shown.find((item) => itemKey(item.Kind, item.ItemId) === id)?.IsCollapsed ?? false,
        },
      ]),
    );
    remember(lanesStep(nodesBack(shown, changes), current));
    void nodes.placeAll(layout.points);
  };

  /** True when the drop changed a lane and was saved here; false leaves it to a plain move. */
  const moveCards = (moves: readonly Moved[]) => {
    const current = lanesRef.current;
    if (!current) return false;
    const bands = laneBands(current, shown);
    let next = current;
    const changes = new Map<string, Placement>();
    for (const moved of moves) {
      const item = shown.find((each) => itemKey(each.Kind, each.ItemId) === moved.id);
      if (!item) continue;
      const target = laneAt(bands, moved.y + NODE_HEIGHT / 2);
      next = target === null ? startLane(next, item) : moveCard(next, moved.id, target);
      changes.set(moved.id, {
        OnCanvas: true,
        X: Math.round(moved.x),
        Y: Math.round(moved.y),
        IsCollapsed: item.IsCollapsed,
      });
    }
    if (next === current) return false;
    const previousMoves: Moved[] = [];
    for (const moved of moves) {
      const item = shown.find((each) => itemKey(each.Kind, each.ItemId) === moved.id);
      if (item && item.X !== null && item.Y !== null) {
        previousMoves.push({ id: moved.id, x: item.X, y: item.Y });
      }
    }
    const forget = remember(lanesStep(nodesBack(shown, changes), current));
    const moved = nodes.move(moves, false);
    put(next, {
      forget,
      prepare: moved,
      rollback: () => {
        if (previousMoves.length > 0) void nodes.move(previousMoves, false);
      },
    });
    return true;
  };

  const rename = (laneId: string, name: string) => {
    const current = lanesRef.current;
    if (!current) return;
    const next = renameLane(current, laneId, name);
    if (next === current) return;
    const forget = remember(lanesStep(null, current));
    put(next, { forget });
  };

  useEffect(() => {
    const current = lanesRef.current;
    if (!current) return;
    const next = reconcile(current, shown, links);
    if (next !== current) put(next);
    const arrivals = placeNewCards(next, shown);
    if (arrivals.size > 0) void nodes.placeAll(arrivals);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, links]);

  const bands = useMemo(() => (lanes ? laneBands(lanes, shown) : []), [lanes, shown]);

  return { lanes, bands, enter, leave, arrange, moveCards, rename, put };
}
