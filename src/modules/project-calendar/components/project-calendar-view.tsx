"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import { formatDate } from "@/lib/format";
import { projectCalendar as projectCalendarMessages } from "@/lib/messages/projects";
import {
  HOUR_PX,
  OPEN_AT_MINUTES,
  layoutDay,
  minutesToPx,
  slotTimes,
} from "@/modules/todo-items/planner";
import { crowdedGroups, overlapBlockView } from "@/modules/todo-items/overlaps";
import { OverlapBadge, OverlapMoreChip } from "@/modules/todo-items/components/overlap-parts";
import {
  CALENDAR_ITEM_KINDS,
  calendarItemHref,
  calendarItemKey,
  calendarItemSlot,
  calendarItemTitle,
  itemsByDay,
  projectCalendarHref,
  toggleCalendarKind,
  weekStart,
  type CalendarItem,
  type CalendarItemKind,
  type CalendarPageState,
} from "../schemas/project-calendar";

const C = projectCalendarMessages;

/** How many items a month cell lists before "+N more". */
const MONTH_CELL_SHOWN = 3;

/** A thin left rule per kind, so a glance tells a milestone from a meeting; the kind is also said. */
const KIND_RULE: Record<CalendarItemKind, string> = {
  todo: "border-l-accent",
  deliverable: "border-l-tone-blue-ink",
  milestone: "border-l-tone-purple-ink",
  meeting: "border-l-tone-green-ink",
  "action-item": "border-l-tone-green-ink",
  sprint: "border-l-tone-orange-ink",
  "board-card": "border-l-tone-orange-ink",
  "risk-issue": "border-l-danger",
  "supplier-contract": "border-l-tone-yellow-ink",
  holiday: "border-l-tone-gray-ink",
  absence: "border-l-tone-gray-ink",
};

export interface ProjectCalendarViewProps {
  projectId: number;
  state: CalendarPageState;
  /** The days on screen: 42 for a month, 7 for a week. */
  days: readonly string[];
  /** The month a month view is of, "YYYY-MM"; days outside it are dimmed. */
  month: string | null;
  previous: string;
  next: string;
  today: string;
  items: readonly CalendarItem[];
}

function ItemChip({ projectId, item }: { projectId: number; item: CalendarItem }) {
  const href = calendarItemHref(projectId, item);
  const title = calendarItemTitle(item);
  const label = `${C.kinds[item.kind]}: ${title}`;
  const className = `block truncate rounded-sm border-l-4 bg-surface px-1.5 py-0.5 text-xs text-ink ${KIND_RULE[item.kind]}`;
  const time = item.startsAt ? `${item.startsAt.slice(11, 16)} ` : "";
  return href ? (
    <Link href={href} title={label} aria-label={label} className={`${className} hover:bg-hover`}>
      {time}
      {title}
    </Link>
  ) : (
    <span title={label} aria-label={label} className={className}>
      {title}
    </span>
  );
}

function MonthCell({
  projectId,
  day,
  items,
  dimmed,
  isToday,
}: {
  projectId: number;
  day: string;
  items: readonly CalendarItem[];
  dimmed: boolean;
  isToday: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, MONTH_CELL_SHOWN);
  const rest = items.length - shown.length;
  return (
    <li
      data-testid={`project-calendar-day-${day}`}
      className={`flex min-h-28 flex-col gap-1 border-t border-l border-line p-1 ${dimmed ? "bg-surface-sunken/60" : "bg-surface"}`}
    >
      <span
        className={`self-end text-xs tabular-nums ${isToday ? "rounded-full bg-accent px-1.5 text-on-accent" : "text-ink-muted"}`}
      >
        {formatDate(day).slice(8)}
      </span>
      <ul className="flex flex-col gap-0.5">
        {shown.map((item) => (
          <li key={calendarItemKey(item)} data-kind={item.kind}>
            <ItemChip projectId={projectId} item={item} />
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={C.moreOnDayLabel(rest, formatDate(day))}
          className="self-start rounded-sm px-1 text-xs font-medium text-accent hover:bg-hover"
        >
          {C.moreOnDay(rest)}
        </button>
      ) : null}
    </li>
  );
}

function WeekDay({
  projectId,
  day,
  items,
}: {
  projectId: number;
  day: string;
  items: readonly CalendarItem[];
}) {
  const blocks = items.flatMap((item) => {
    const slot = calendarItemSlot(item);
    return slot ? [{ ...slot, item }] : [];
  });
  const placed = layoutDay(blocks, day);
  return (
    <div
      data-testid={`project-calendar-week-${day}`}
      className="relative border-l border-line"
      style={{ height: HOUR_PX * 24 }}
    >
      {Array.from({ length: 24 }, (_, hour) => (
        <div
          key={hour}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 border-t border-line/60"
          style={{ top: hour * HOUR_PX }}
        />
      ))}
      {placed.map((entry) => {
        const { item } = entry.entry;
        const title = calendarItemTitle(item);
        const view = overlapBlockView(entry, title);
        if (!view.shown) return null;
        const href = calendarItemHref(projectId, item);
        const style = {
          top: minutesToPx(entry.top),
          height: Math.max(minutesToPx(entry.bottom - entry.top), 16),
          left: `calc(${(entry.column / view.columns) * 100}% + 2px)`,
          width: `calc(${100 / view.columns}% - 4px)`,
        };
        const className = `absolute overflow-hidden rounded-md border px-1.5 py-0.5 text-xs ${view.tone ?? "border-line bg-surface-raised text-ink"}`;
        const body = (
          <>
            <OverlapBadge badge={view.badge} />
            {view.narrow ? (
              <span className="block truncate tabular-nums">{entry.entry.start.slice(11, 16)}</span>
            ) : (
              <>
                <span className="block truncate font-medium">{title}</span>
                <span className="block tabular-nums">{slotTimes(entry.entry)}</span>
              </>
            )}
          </>
        );
        return href ? (
          <Link
            key={calendarItemKey(item)}
            href={href}
            aria-label={view.label}
            title={view.label}
            data-testid="project-calendar-block"
            data-kind={item.kind}
            className={`${className} hover:ring-2 hover:ring-accent`}
            style={style}
          >
            {body}
          </Link>
        ) : (
          <div
            key={calendarItemKey(item)}
            role="img"
            aria-label={view.label}
            title={view.label}
            data-testid="project-calendar-block"
            data-kind={item.kind}
            className={className}
            style={style}
          >
            {body}
          </div>
        );
      })}
      {crowdedGroups(placed).map((group) => (
        <OverlapMoreChip
          key={group.group}
          hidden={group.hidden}
          style={{ top: minutesToPx(group.top) }}
          items={group.entries.map(({ entry }) => ({
            key: calendarItemKey(entry.item),
            label: `${calendarItemTitle(entry.item)} ${slotTimes(entry)}`,
            href: calendarItemHref(projectId, entry.item),
          }))}
        />
      ))}
    </div>
  );
}

function WeekView({
  projectId,
  days,
  byDay,
}: {
  projectId: number;
  days: readonly string[];
  byDay: Map<string, CalendarItem[]>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = minutesToPx(OPEN_AT_MINUTES);
  }, []);
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <div className="min-w-[48rem]">
        <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] border-b border-line bg-surface-raised">
          <span className="p-1 text-[11px] text-ink-muted">{C.allDay}</span>
          {days.map((day) => {
            const allDay = (byDay.get(day) ?? []).filter((item) => calendarItemSlot(item) === null);
            return (
              <div key={day} className="flex flex-col gap-0.5 border-l border-line p-1">
                <span className="text-xs font-medium text-ink tabular-nums">{formatDate(day)}</span>
                {allDay.map((item) => (
                  <ItemChip key={calendarItemKey(item)} projectId={projectId} item={item} />
                ))}
              </div>
            );
          })}
        </div>
        <div ref={scrollRef} className="max-h-[32rem] overflow-y-auto">
          <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))]">
            <div className="relative" style={{ height: HOUR_PX * 24 }}>
              {Array.from({ length: 24 }, (_, hour) => (
                <span
                  key={hour}
                  aria-hidden
                  className="absolute right-1 text-[10px] text-ink-muted tabular-nums"
                  style={{ top: hour * HOUR_PX }}
                >
                  {`${String(hour).padStart(2, "0")}:00`}
                </span>
              ))}
            </div>
            {days.map((day) => (
              <WeekDay key={day} projectId={projectId} day={day} items={byDay.get(day) ?? []} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Everything dated in the project on one calendar: filter pills per kind, a month or a week.
 * In a week, timed items sharing an hour sit side by side exactly as on the planner, each with
 * its own tone, position badge and full name, and a "+N" list when a group is too wide.
 */
export function ProjectCalendarView({
  projectId,
  state,
  days,
  month,
  previous,
  next,
  today,
  items,
}: ProjectCalendarViewProps) {
  const router = useAskingRouter();
  const from = days[0] ?? today;
  const to = days[days.length - 1] ?? today;
  const byDay = itemsByDay(items, from, to);
  const href = (change: Partial<CalendarPageState>) =>
    projectCalendarHref(projectId, { ...state, ...change });
  const pill = (active: boolean) =>
    `inline-flex min-h-control items-center rounded-full border px-3 text-xs font-medium ${
      active
        ? "border-accent bg-accent-soft text-accent-strong"
        : "border-line bg-surface text-ink-muted hover:bg-hover hover:text-ink"
    }`;
  const todayAnchor = state.span === "month" ? today.slice(0, 7) : weekStart(today);

  return (
    <section className="flex flex-col gap-3" data-testid="project-calendar">
      <div role="group" aria-label={C.filterLabel} className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={state.kinds.length === 0}
          onClick={() => router.push(href({ kinds: [] }))}
          className={pill(state.kinds.length === 0)}
        >
          {C.allKinds}
        </button>
        {CALENDAR_ITEM_KINDS.map((kind) => {
          const active = state.kinds.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={active}
              data-testid={`project-calendar-filter-${kind}`}
              onClick={() => router.push(href({ kinds: toggleCalendarKind(state.kinds, kind) }))}
              className={pill(active)}
            >
              {C.kinds[kind]}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={C.spanLabel}
          className="inline-flex rounded-md border border-line"
        >
          {(["month", "week"] as const).map((span) => (
            <Link
              key={span}
              href={href({ span, anchor: span === "month" ? from.slice(0, 7) : weekStart(from) })}
              aria-current={state.span === span ? "page" : undefined}
              className={`inline-flex min-h-control items-center px-3 text-sm first:rounded-l-md last:rounded-r-md ${
                state.span === span
                  ? "bg-accent-soft text-accent"
                  : "text-ink-muted hover:bg-surface-raised"
              }`}
            >
              {C[span]}
            </Link>
          ))}
        </div>
        <Link
          href={href({ anchor: previous })}
          className="rounded-md border border-line px-3 py-2 text-sm hover:bg-hover"
        >
          {C.previous}
        </Link>
        <Link
          href={href({ anchor: todayAnchor })}
          className="rounded-md border border-line px-3 py-2 text-sm hover:bg-hover"
        >
          {C.today}
        </Link>
        <Link
          href={href({ anchor: next })}
          className="rounded-md border border-line px-3 py-2 text-sm hover:bg-hover"
        >
          {C.next}
        </Link>
        <h2 className="text-heading font-semibold text-ink tabular-nums" aria-live="polite">
          {state.span === "month" && month ? month : C.weekOf(formatDate(from))}
        </h2>
      </div>
      {items.length === 0 ? <p className="text-sm text-ink-muted">{C.empty}</p> : null}
      {state.span === "month" ? (
        <ul className="grid grid-cols-7 overflow-hidden rounded-md border-r border-b border-line">
          {days.map((day) => (
            <MonthCell
              key={day}
              projectId={projectId}
              day={day}
              items={byDay.get(day) ?? []}
              dimmed={month !== null && !day.startsWith(month)}
              isToday={day === today}
            />
          ))}
        </ul>
      ) : (
        <WeekView projectId={projectId} days={days} byDay={byDay} />
      )}
    </section>
  );
}
