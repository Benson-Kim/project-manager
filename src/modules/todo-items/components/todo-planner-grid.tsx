"use client";

import type { DragEvent, MouseEvent, PointerEvent as ReactPointerEvent, Ref } from "react";
import { todoItems } from "@/lib/messages/todos";
import { crowdedGroups, overlapBlockView } from "../overlaps";
import {
  DAY_MINUTES,
  HOUR_PX,
  SLOT_MINUTES,
  daySpan,
  gripHeight,
  layoutDay,
  minutesToPx,
  slotTimes,
  type PlannerBlock as PlannerEntry,
  type Slot,
} from "../planner";
import { OverlapBadge, OverlapMoreChip } from "./overlap-parts";
import { TimeOffBadge } from "./time-off";
import { HOURS, MIN_BLOCK_HEIGHT, QUARTERS, columnsClass, type Edit } from "./todo-planner-helpers";

const P = todoItems.planner;

export function PlannerDayGrid({
  days,
  today,
  canAdd,
  shown,
  sweep,
  newEntry,
  drawn,
  selectedId,
  scrollerRef,
  columnsRef,
  editable,
  waiting,
  statusClass,
  partOfOpening,
  onSweepStart,
  onSweepMove,
  onSweepEnd,
  onSweepCancel,
  onDragOver,
  onDrop,
  onEntryPointerDown,
  onEntryCancelGesture,
  onOpenFrom,
  onSelect,
}: {
  days: string[];
  today: string;
  canAdd: boolean;
  shown: readonly PlannerEntry[];
  sweep: { day: string; from: number; to: number } | null;
  newEntry: Edit | null;
  drawn: Slot | null;
  selectedId: number | null;
  scrollerRef: Ref<HTMLDivElement>;
  columnsRef: { current: (HTMLDivElement | null)[] };
  editable: (entry: PlannerEntry) => boolean;
  waiting: (entry: PlannerEntry) => boolean;
  statusClass: (status: string | null | undefined) => string;
  partOfOpening: (e: { timeStamp: number }) => boolean;
  onSweepStart: (e: ReactPointerEvent<HTMLDivElement>, day: string) => void;
  onSweepMove: (e: ReactPointerEvent<HTMLDivElement>, day: string) => void;
  onSweepEnd: (day: string) => void;
  onSweepCancel: () => void;
  onDragOver: (e: DragEvent<HTMLDivElement>) => void;
  onDrop: (e: DragEvent<HTMLDivElement>, day: string) => void;
  onEntryPointerDown: (
    e: ReactPointerEvent<HTMLElement>,
    entry: PlannerEntry,
    mode: "move" | "resize",
    day: string,
  ) => void;
  onEntryCancelGesture: () => void;
  onOpenFrom: (e: MouseEvent<HTMLElement>, entry: PlannerEntry) => void;
  onSelect: (entry: PlannerEntry) => void;
}) {
  return (
    <div className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line">
      <div className="min-w-[36rem]">
        <div className={`${columnsClass} border-b border-line`}>
          <span />
          {days.map((day) => (
            <div
              key={day}
              aria-current={day === today ? "date" : undefined}
              className={`border-l border-line px-2 py-2 text-center text-sm font-semibold tabular-nums ${
                day === today ? "text-accent" : "text-ink"
              }`}
            >
              {day}
            </div>
          ))}
        </div>
        <div
          ref={scrollerRef}
          role="region"
          aria-label={P.name}
          tabIndex={0}
          data-testid="planner-scroll"
          className="h-[32rem] overflow-y-auto"
          onMouseDown={(e) => {
            // Keep the cursor in the open block's title: this press is the rest of the
            // double click that opened it, and the grid only came under it meanwhile.
            if (partOfOpening(e)) e.preventDefault();
          }}
        >
          <div className={columnsClass} style={{ height: minutesToPx(DAY_MINUTES) }}>
            <div className="relative">
              {HOURS.map((hour) => (
                <span
                  key={hour}
                  className="absolute right-2 -translate-y-1/2 text-xs tabular-nums text-ink-muted"
                  style={{ top: hour * HOUR_PX }}
                >
                  {`${String(hour).padStart(2, "0")}:00`}
                </span>
              ))}
            </div>
            {days.map((day, index) => {
              const drawnSpan = drawn ? daySpan(drawn, day) : null;
              return (
                <div
                  key={day}
                  ref={(column) => {
                    columnsRef.current[index] = column;
                  }}
                  data-testid={`planner-day-${day}`}
                  className={`relative border-l border-line ${canAdd ? "cursor-cell" : ""}`}
                  onPointerDown={(e) => onSweepStart(e, day)}
                  onPointerMove={(e) => onSweepMove(e, day)}
                  onPointerUp={() => onSweepEnd(day)}
                  onPointerCancel={onSweepCancel}
                  onDragOver={onDragOver}
                  onDrop={(e) => onDrop(e, day)}
                >
                  {sweep?.day === day ? (
                    <div
                      aria-hidden
                      data-testid="planner-sweep"
                      className="pointer-events-none absolute inset-x-1 z-10 rounded-md border border-accent bg-accent-soft/70"
                      style={{
                        top: minutesToPx(Math.min(sweep.from, sweep.to)),
                        height: minutesToPx(Math.abs(sweep.to - sweep.from) + SLOT_MINUTES),
                      }}
                    />
                  ) : null}
                  {newEntry && drawnSpan ? (
                    <div
                      aria-hidden
                      data-testid="planner-pending"
                      className="pointer-events-none absolute inset-x-1 z-10 overflow-hidden rounded-md border border-dashed border-accent bg-accent-soft/70 px-1.5 py-0.5 text-xs text-accent-strong"
                      style={{
                        top: minutesToPx(drawnSpan.top),
                        height: Math.max(
                          minutesToPx(drawnSpan.bottom - drawnSpan.top),
                          MIN_BLOCK_HEIGHT,
                        ),
                      }}
                    >
                      <span className="block truncate font-medium">
                        {newEntry.title.trim() || P.newEntry}
                      </span>
                      <span className="block tabular-nums">
                        {newEntry.start}-{newEntry.end}
                      </span>
                    </div>
                  ) : null}
                  {QUARTERS.map((quarter) => (
                    <div
                      key={quarter}
                      aria-hidden
                      className={`pointer-events-none absolute inset-x-0 border-t ${
                        quarter % 4 === 0 ? "border-line" : "border-dashed border-line/40"
                      }`}
                      style={{ top: (quarter * HOUR_PX) / 4 }}
                    />
                  ))}
                  {layoutDay(shown, day).map((placed) => {
                    const { entry, top, bottom, column, ends } = placed;
                    const view = overlapBlockView(placed, entry.title);
                    if (!view.shown) return null;
                    const count = view.columns;
                    const height = Math.max(minutesToPx(bottom - top), MIN_BLOCK_HEIGHT);
                    const compactBlock = height <= 28;
                    return (
                      <div
                        key={
                          entry.occursAt
                            ? `${entry.todoItemId}@${entry.occursAt}`
                            : entry.todoItemId
                        }
                        className="group absolute"
                        style={{
                          top: minutesToPx(top),
                          height,
                          left: `calc(${(column / count) * 100}% + 2px)`,
                          width: `calc(${100 / count}% - 4px)`,
                        }}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          aria-pressed={selectedId === entry.todoItemId}
                          aria-label={view.label}
                          title={view.label}
                          data-testid="planner-entry"
                          data-todo-id={entry.todoItemId}
                          data-status={entry.status ?? ""}
                          data-held={waiting(entry) ? "true" : undefined}
                          data-overlap={view.badge ?? undefined}
                          className={`relative h-full w-full ${editable(entry) ? "cursor-grab" : "cursor-pointer"} touch-none select-none overflow-hidden rounded-md border px-1.5 py-0.5 text-xs ${view.tone ?? statusClass(entry.status)} ${
                            waiting(entry) ? "border-dashed" : ""
                          } ${selectedId === entry.todoItemId ? "ring-2 ring-accent" : ""}`}
                          onPointerDown={(e) => onEntryPointerDown(e, entry, "move", day)}
                          onPointerCancel={onEntryCancelGesture}
                          onDoubleClick={(e) => onOpenFrom(e, entry)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "F2") {
                              e.preventDefault();
                              onOpenFrom(e as unknown as MouseEvent<HTMLElement>, entry);
                              return;
                            }
                            if (e.key === " ") {
                              e.preventDefault();
                              onSelect(entry);
                            }
                          }}
                        >
                          <OverlapBadge badge={view.badge} />
                          {view.narrow ? (
                            <span className="block truncate tabular-nums">
                              {entry.start.slice(11, 16)}
                            </span>
                          ) : (
                            <>
                              <span className="block truncate pr-6 font-medium">{entry.title}</span>
                              <TimeOffBadge
                                personId={entry.assigneePersonId}
                                day={day}
                                className="text-[0.65rem]"
                              />
                              <span className="block tabular-nums">{slotTimes(entry)}</span>
                            </>
                          )}
                          {editable(entry) && ends ? (
                            <span
                              aria-hidden
                              title={P.resize}
                              data-testid="planner-entry-resize"
                              className="absolute inset-x-0 bottom-0 cursor-ns-resize rounded-b-md hover:bg-ink/15"
                              style={{ height: gripHeight(height) }}
                              onPointerDown={(e) => onEntryPointerDown(e, entry, "resize", day)}
                            />
                          ) : null}
                        </div>
                        <button
                          type="button"
                          data-testid="planner-entry-open"
                          aria-label={`${P.open}: ${entry.title}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => onOpenFrom(e, entry)}
                          className={`absolute ${compactBlock ? "top-0 right-0" : "top-0.5 right-0.5"} z-10 flex size-6 cursor-pointer items-center justify-center rounded border border-line/60 bg-surface/95 text-ink opacity-0 transition-opacity hover:bg-surface focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100`}
                        >
                          <svg
                            viewBox="0 0 16 16"
                            aria-hidden="true"
                            className="size-3.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M6.5 3.5H4a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V9.5M9.5 3.5h3v3M7 9l5.5-5.5" />
                          </svg>
                        </button>
                      </div>
                    );
                  })}
                  {crowdedGroups(layoutDay(shown, day)).map((group) => (
                    <OverlapMoreChip
                      key={group.group}
                      hidden={group.hidden}
                      style={{ top: minutesToPx(group.top) }}
                      items={group.entries.map(({ entry }) => ({
                        key: entry.occursAt
                          ? `${entry.todoItemId}@${entry.occursAt}`
                          : String(entry.todoItemId),
                        label: `${entry.title} ${slotTimes(entry)}`,
                        onSelect: () => onSelect(entry),
                      }))}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
