"use client";

import { useEffect, useRef } from "react";
import {
  NodeResizeControl,
  ResizeControlVariant,
  useStore,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { bpmn as bpmnMessages } from "@/lib/messages/diagrams";
import { DIAGRAM_LIMITS, poolHeight, type BpmnLane, type BpmnPool } from "../model/diagram";
import { LANE_HEADER, laneRects, POOL_HEADER } from "../model/edit";
import { InlineText, useBoard } from "./board-context";
import { boardAnchorKey, POOL_DRAG_HANDLE } from "./board-model";

const M = bpmnMessages;

export type PoolNodeData = { pool: BpmnPool };
export type PoolFlowNode = Node<PoolNodeData, "pool">;

const HEADER = `${POOL_DRAG_HANDLE} absolute top-0 flex h-full cursor-move items-center justify-center overflow-hidden border-r border-ink-muted bg-surface-raised`;
const VERTICAL = "rotate-180 truncate text-xs font-semibold [writing-mode:vertical-rl]";
const LANE_STEP = 10;

/**
 * A pool and its lanes. Only the heading strips take the pointer, so a click in a lane reaches
 * the connectors and the canvas under it; dragging a heading moves the pool with what is in it.
 */
export function PoolNode({ data, selected }: NodeProps<PoolFlowNode>) {
  const board = useBoard();
  const zoom = useStore((state) => state.transform[2]);
  const { pool } = data;
  const height = poolHeight(pool);
  const showLanes = pool.lanes.length > 1;
  const editingPool = board.editingId === pool.id;

  const resizeLaneBy = (lane: BpmnLane, delta: number) => {
    board.beginGesture();
    board.resizeLane(pool.id, lane.id, lane.height + delta);
    board.endGesture();
  };

  const laneCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => laneCleanupRef.current?.(), []);

  const startLaneDrag = (lane: BpmnLane) => (event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    laneCleanupRef.current?.();
    const startY = event.clientY;
    board.beginGesture();
    let ended = false;
    const move = (moved: PointerEvent) =>
      board.resizeLane(pool.id, lane.id, lane.height + (moved.clientY - startY) / zoom);
    const finish = () => {
      if (ended) return;
      ended = true;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      if (laneCleanupRef.current === finish) laneCleanupRef.current = null;
      board.endGesture();
    };
    laneCleanupRef.current = finish;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const laneTops = laneRects(pool).map((rect) => rect.y - pool.y);
  return (
    <div
      data-testid="bpmn-pool"
      data-name={pool.name}
      className="relative"
      style={{ width: pool.width, height, pointerEvents: "none" }}
    >
      <div
        className={`absolute inset-0 border-2 ${selected ? "border-accent" : "border-ink-muted"}`}
      />
      <div
        data-testid="bpmn-pool-header"
        data-cl-place={boardAnchorKey("pool", pool.id)}
        title={pool.name}
        className={`${HEADER} group left-0`}
        style={{ width: POOL_HEADER, pointerEvents: "auto" }}
        onDoubleClick={() => {
          if (board.canEdit) board.startEdit(pool.id);
        }}
        onKeyDown={(event) => {
          if (board.canEdit && !editingPool && (event.key === "Enter" || event.key === "F2")) {
            event.preventDefault();
            event.stopPropagation();
            board.startEdit(pool.id);
          }
        }}
      >
        <span className={`${VERTICAL} text-ink`}>{pool.name}</span>
        {board.canEdit && !editingPool ? (
          <button
            type="button"
            aria-label={`${M.menu.rename}: ${pool.name}`}
            className={`nodrag nopan absolute bottom-1 left-1/2 flex size-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded text-ink-muted transition-opacity hover:bg-surface hover:text-ink ${
              selected
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            }`}
            onClick={(event) => {
              event.stopPropagation();
              board.startEdit(pool.id);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <svg
              viewBox="0 0 16 16"
              className="size-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L5.5 12.7l-3 .8.8-3 8.2-8z" />
            </svg>
          </button>
        ) : null}
      </div>
      {editingPool ? (
        <div
          className="absolute z-10 w-56"
          style={{ left: POOL_HEADER + 4, top: 4, pointerEvents: "auto" }}
        >
          <InlineText
            value={pool.name}
            label={M.poolName}
            maxLength={DIAGRAM_LIMITS.name}
            className="w-full"
            onCommit={(name) => {
              board.renamePool(pool.id, name);
              board.stopEdit();
            }}
            onCancel={board.stopEdit}
          />
        </div>
      ) : null}
      {pool.lanes.map((lane, index) => {
        const laneTop = laneTops[index]!;
        const editingLane = board.editingId === lane.id;
        return (
          <div
            key={lane.id}
            data-testid="bpmn-lane"
            data-name={lane.name}
            className={`absolute ${index < pool.lanes.length - 1 ? "border-b border-ink-muted" : ""}`}
            style={{
              left: POOL_HEADER,
              top: laneTop,
              width: pool.width - POOL_HEADER,
              height: lane.height,
            }}
          >
            {showLanes ? (
              <div
                data-testid="bpmn-lane-header"
                title={lane.name}
                className={`${HEADER} group left-0`}
                style={{ width: LANE_HEADER, pointerEvents: "auto" }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (board.canEdit) board.startEdit(lane.id);
                }}
                onKeyDown={(event) => {
                  if (
                    board.canEdit &&
                    !editingLane &&
                    (event.key === "Enter" || event.key === "F2")
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    board.startEdit(lane.id);
                  }
                }}
              >
                <span className={`${VERTICAL} text-ink-muted`}>{lane.name}</span>
                {board.canEdit && selected ? (
                  <button
                    type="button"
                    data-testid="bpmn-remove-lane"
                    aria-label={M.removeLane(lane.name)}
                    title={M.removeLane(lane.name)}
                    className="nodrag absolute top-1 left-1/2 flex size-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded text-xs leading-none text-ink-muted hover:bg-surface hover:text-danger"
                    onClick={(event) => {
                      event.stopPropagation();
                      board.removeLane(pool.id, lane.id);
                    }}
                  >
                    ×
                  </button>
                ) : null}
                {board.canEdit && !editingLane ? (
                  <button
                    type="button"
                    aria-label={`${M.menu.rename}: ${lane.name}`}
                    className={`nodrag nopan absolute bottom-1 left-1/2 flex size-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded text-ink-muted transition-opacity hover:bg-surface hover:text-ink ${
                      selected
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    }`}
                    onClick={(event) => {
                      event.stopPropagation();
                      board.startEdit(lane.id);
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    <svg
                      viewBox="0 0 16 16"
                      className="size-3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      aria-hidden="true"
                    >
                      <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L5.5 12.7l-3 .8.8-3 8.2-8z" />
                    </svg>
                  </button>
                ) : null}
              </div>
            ) : null}
            {editingLane ? (
              <div
                className="absolute z-10 w-48"
                style={{ left: LANE_HEADER + 4, top: 4, pointerEvents: "auto" }}
              >
                <InlineText
                  value={lane.name}
                  label={M.laneNameLabel}
                  maxLength={DIAGRAM_LIMITS.name}
                  className="w-full"
                  onCommit={(name) => {
                    board.renameLane(pool.id, lane.id, name);
                    board.stopEdit();
                  }}
                  onCancel={board.stopEdit}
                />
              </div>
            ) : null}
            {board.canEdit ? (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={M.resizeLane(lane.name)}
                aria-valuenow={lane.height}
                aria-valuemin={DIAGRAM_LIMITS.minLane}
                aria-valuemax={DIAGRAM_LIMITS.maxSize}
                tabIndex={0}
                data-testid="bpmn-lane-resize"
                className="nodrag absolute -bottom-1 left-0 h-2 w-full cursor-row-resize hover:bg-accent/30 focus-visible:bg-accent/30 focus-visible:outline-none after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0"
                style={{ pointerEvents: "auto" }}
                onPointerDown={startLaneDrag(lane)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    event.stopPropagation();
                    resizeLaneBy(lane, event.key === "ArrowUp" ? -LANE_STEP : LANE_STEP);
                  }
                }}
              />
            ) : null}
          </div>
        );
      })}
      {board.canEdit && selected && pool.lanes.length < DIAGRAM_LIMITS.lanesPerPool ? (
        <button
          type="button"
          data-testid="bpmn-add-lane"
          className="nodrag absolute left-0 inline-flex min-h-6 items-center rounded-b border border-t-0 border-ink-muted bg-surface px-2 py-0.5 text-xs text-ink hover:bg-surface-raised"
          style={{ top: height, pointerEvents: "auto" }}
          onClick={(event) => {
            event.stopPropagation();
            board.addLane(pool.id);
          }}
        >
          + {M.addLane}
        </button>
      ) : null}
      {board.canEdit ? (
        <NodeResizeControl
          position="right"
          variant={ResizeControlVariant.Line}
          minWidth={POOL_HEADER + LANE_HEADER + 60}
          minHeight={height}
          maxHeight={height}
          style={{ pointerEvents: "auto", borderWidth: 4, borderColor: "transparent" }}
          onResizeStart={board.beginGesture}
          onResizeEnd={board.endGesture}
        />
      ) : null}
    </div>
  );
}
