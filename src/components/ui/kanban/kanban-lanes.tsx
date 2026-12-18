"use client";

import { useRef, type RefObject } from "react";
import { StickyScrollbar } from "@/components/ui/data-view/sticky-scrollbar";
import { DRAG_SOURCE, DragHandle } from "@/components/ui/drag/drag-look";
import { DROP_MS, type ListDrop, type usePointerDrag } from "@/components/ui/drag/use-pointer-drag";
import { useFlip } from "@/components/ui/motion/use-flip";

/**
 * The Kanban lanes (ADR-0049's board), shared by the Kanban boards and the to-do board so the
 * look, the pointer drag, the drop animation and the reachable scrollbar are one thing. The caller
 * owns the drag (usePointerDrag) and what a drop means; this draws the lanes, previews a drop
 * while it hovers, and gives each card its draggable shell.
 */

export type LaneTone = "gray" | "blue" | "orange" | "purple" | "green";

/** A lane's top border: where its cards sit in the flow. */
export const LANE_TOP: Record<LaneTone, string> = {
  gray: "border-t-tone-gray-ink",
  blue: "border-t-tone-blue-ink",
  orange: "border-t-tone-orange-ink",
  purple: "border-t-tone-purple-ink",
  green: "border-t-tone-green-ink",
};

export const kanbanTitleClass =
  "line-clamp-3 min-h-6 w-full cursor-pointer py-1 text-left text-[13px] leading-snug font-semibold text-accent-strong";
export const kanbanDescriptionClass = "line-clamp-2 text-[11px] leading-snug text-ink-muted";

/** The drag handle: shown on hover or focus where a pointer can hover; always on a touch screen. */
const handleReveal =
  "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100";

export function kanbanCardClass(dragging: boolean): string {
  return `group/card relative flex flex-col gap-1.5 rounded-xl border bg-surface py-3 pr-3 pl-7 transition-colors ${
    dragging ? DRAG_SOURCE : "border-line hover:border-coral focus-within:border-coral"
  }`;
}

export interface KanbanLane {
  /** The lane's `data-drag-lane`: what a drop names. */
  key: string;
  name: string;
  /** The count in the lane's header (a column's WIP count, or the cards in it). */
  count: number;
  limit?: number | null;
  /** The count is at or over its limit. */
  full?: boolean;
  tone: LaneTone;
  /** Under the cards: the lane's "+ New card". */
  footer?: React.ReactNode;
  testId?: string;
}

export function KanbanLanes<T>({
  lanes,
  items,
  idOf,
  laneOf,
  preview,
  drag,
  canDrag,
  dragLabel,
  cardProps,
  renderCard,
  pending = false,
  laneRef: outerRef,
}: {
  lanes: readonly KanbanLane[];
  /** The cards to show (already filtered), in their order. */
  items: readonly T[];
  idOf: (item: T) => number;
  laneOf: (item: T) => string;
  /** The cards as they would be after `drop`, shown while it hovers; null keeps them. */
  preview: (items: readonly T[], drop: ListDrop) => readonly T[] | null;
  drag: ReturnType<typeof usePointerDrag>;
  canDrag: (item: T) => boolean;
  /** The drag handle's name, for the card. */
  dragLabel: (item: T) => string;
  /** More attributes for a card's shell (an anchor id, test ids). */
  cardProps?: (item: T) => React.HTMLAttributes<HTMLElement> & Record<`data-${string}`, unknown>;
  renderCard: (item: T) => React.ReactNode;
  pending?: boolean;
  laneRef?: RefObject<HTMLDivElement | null>;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const laneRef = outerRef ?? ownRef;
  const shown = (drag.over && preview(items, drag.over)) || items;
  const order = lanes
    .map(
      (lane) =>
        `${lane.key}:${shown
          .filter((i) => laneOf(i) === lane.key)
          .map(idOf)
          .join(",")}`,
    )
    .join("|");
  useFlip(laneRef, order, { attribute: "data-drag-item", duration: DROP_MS });
  return (
    <>
      {/*
        The lanes scroll sideways in their own box, which puts that box's horizontal scrollbar
        under the tallest lane — out of reach until you have scrolled past every card (client
        feedback 2026-10-31, after the same complaint about the datasheet, the WBS and the Gantt).
        StickyScrollbar mirrors it within reach and is the only one shown: the box's own bar
        (--hbar tall, which the bar measures) hangs below the clip, while wheel, touch, keyboard
        and the drag's edge auto-scroll still scroll the box. `clip`, unlike `hidden`, makes no
        scroll container, so the bar below still sticks to the page; `flow-root` keeps the
        negative margin inside the clip instead of pulling the bar up over the hidden one.
      */}
      <div className="flow-root overflow-clip print:overflow-visible">
        <div
          ref={laneRef}
          data-drag-container
          className="relative mb-[calc(var(--hbar,0px)*-1)] flex items-start gap-3.5 overflow-x-auto pb-6 print:mb-0 print:overflow-visible"
          aria-busy={pending}
        >
          {lanes.map((lane) => (
            <section
              key={lane.key}
              aria-label={lane.name}
              data-testid={lane.testId}
              className={`flex w-[290px] flex-none flex-col rounded-2xl border border-t-[3px] border-line bg-surface-sunken ${LANE_TOP[lane.tone]}`}
              data-drag-lane={lane.key}
            >
              <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                <h2 className="text-[13px] font-semibold">{lane.name}</h2>
                <span
                  data-testid="kanban-lane-count"
                  className={`rounded-full border px-2 text-[11px] ${lane.full ? "border-danger text-danger" : "border-line text-ink-muted"}`}
                >
                  {lane.count}
                  {lane.limit != null ? ` / ${lane.limit}` : ""}
                </span>
              </header>
              <div className="flex min-h-30 flex-1 flex-col gap-2.5 p-2.5">
                {shown
                  .filter((item) => laneOf(item) === lane.key)
                  .map((item) => {
                    const id = idOf(item);
                    const draggable = canDrag(item);
                    return (
                      <article
                        key={id}
                        {...cardProps?.(item)}
                        data-drag-item={id}
                        className={`${kanbanCardClass(drag.dragging === id)} ${draggable ? "select-none" : ""}`}
                        {...(draggable ? drag.bind(id) : {})}
                      >
                        {draggable ? (
                          <DragHandle
                            label={dragLabel(item)}
                            className={`absolute top-1/2 -left-px z-10 h-10 w-6 -translate-y-1/2 rounded-r-md ${handleReveal}`}
                          />
                        ) : null}
                        {renderCard(item)}
                      </article>
                    );
                  })}
              </div>
              {lane.footer}
            </section>
          ))}
        </div>
      </div>
      <StickyScrollbar targetRef={laneRef} />
    </>
  );
}
