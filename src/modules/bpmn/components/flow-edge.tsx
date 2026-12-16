"use client";

import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { bpmn as bpmnMessages } from "@/lib/messages/diagrams";
import { DIAGRAM_LIMITS, type BpmnFlow, type FlowKind } from "../model/diagram";
import { defaultSlash, FLOW_DASH } from "../model/svg";
import { boardAnchorKey } from "./board-model";
import { InlineText, useBoard } from "./board-context";

const M = bpmnMessages;

export type FlowEdgeData = { flow: BpmnFlow };
export type FlowFlowEdge = Edge<FlowEdgeData, "flow">;

const END_MARKER: Record<FlowKind, string | null> = {
  sequence: "arrow",
  default: "arrow",
  message: "open-arrow",
  association: null,
};

const markerUrl = (name: string, selected: boolean) =>
  `url(#bpmn-${name}${selected ? "-selected" : ""})`;

/** The arrowheads every connector refers to, in the ink and the selection colours. */
export function FlowMarkers() {
  const variants = [
    { suffix: "", colour: "var(--ink)" },
    { suffix: "-selected", colour: "var(--accent)" },
  ];
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs>
        {variants.map(({ suffix, colour }) => (
          <g key={suffix}>
            <marker
              id={`bpmn-arrow${suffix}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 Z" style={{ fill: colour }} />
            </marker>
            <marker
              id={`bpmn-open-arrow${suffix}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="9"
              markerHeight="9"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 0 L 10 5 L 0 10 Z"
                style={{ fill: "var(--surface)", stroke: colour, strokeWidth: 1 }}
              />
            </marker>
            <marker
              id={`bpmn-circle${suffix}`}
              viewBox="0 0 10 10"
              refX="5"
              refY="5"
              markerWidth="8"
              markerHeight="8"
            >
              <circle
                cx="5"
                cy="5"
                r="4"
                style={{ fill: "var(--surface)", stroke: colour, strokeWidth: 1 }}
              />
            </marker>
          </g>
        ))}
      </defs>
    </svg>
  );
}

/** A sequence, message, default flow or association, with the text written on it. */
export function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected = false,
}: EdgeProps<FlowFlowEdge>) {
  const board = useBoard();
  if (!data) return null;
  const { flow } = data;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 6,
  });
  const stroke = selected ? "var(--accent)" : "var(--ink)";
  const end = END_MARKER[flow.kind];
  const editing = board.editingId === flow.id;
  const labelStyle = {
    transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
  };

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={18}
        markerEnd={end ? markerUrl(end, selected) : undefined}
        markerStart={flow.kind === "message" ? markerUrl("circle", selected) : undefined}
        style={{ stroke, strokeWidth: selected ? 2 : 1.5, strokeDasharray: FLOW_DASH[flow.kind] }}
      />
      {flow.kind === "default" ? (
        <path
          d={defaultSlash({ x: sourceX, y: sourceY }, flow.sourceSide)}
          style={{ stroke, strokeWidth: 1.5 }}
        />
      ) : null}
      <EdgeLabelRenderer>
        <span
          aria-hidden="true"
          data-cl-place={boardAnchorKey("flow", flow.id)}
          className="pointer-events-none absolute size-px"
          style={labelStyle}
        />
        {editing ? (
          <div
            className="nodrag nopan absolute z-10 w-48"
            style={{ ...labelStyle, pointerEvents: "all" }}
          >
            <InlineText
              value={flow.label}
              label={M.flowText}
              maxLength={DIAGRAM_LIMITS.label}
              className="w-full"
              onCommit={(text) => {
                board.setFlowLabel(flow.id, text);
                board.stopEdit();
              }}
              onCancel={board.stopEdit}
            />
          </div>
        ) : flow.label || (selected && board.canEdit) ? (
          <div
            className="nodrag nopan group absolute flex items-center gap-1"
            style={{ ...labelStyle, pointerEvents: "all" }}
          >
            {flow.label ? (
              <div
                data-testid="bpmn-flow-label"
                tabIndex={board.canEdit ? 0 : undefined}
                className={`max-w-48 rounded bg-surface/90 px-1 text-center text-xs leading-tight whitespace-pre-wrap break-words ${
                  selected ? "text-accent" : "text-ink"
                }`}
                onDoubleClick={() => {
                  if (board.canEdit) board.startEdit(flow.id);
                }}
                onKeyDown={(event) => {
                  if (board.canEdit && (event.key === "Enter" || event.key === "F2")) {
                    event.preventDefault();
                    event.stopPropagation();
                    board.startEdit(flow.id);
                  }
                }}
              >
                {flow.label}
              </div>
            ) : null}
            {board.canEdit ? (
              <button
                type="button"
                aria-label={M.menu.editText}
                onClick={(event) => {
                  event.stopPropagation();
                  board.startEdit(flow.id);
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                className={`flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line bg-surface text-ink-muted shadow-sm transition-opacity hover:border-accent hover:text-ink ${
                  selected
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                }`}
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
      </EdgeLabelRenderer>
    </>
  );
}
