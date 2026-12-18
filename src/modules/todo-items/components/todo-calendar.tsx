"use client";

import { useState } from "react";
import { BELL_TONES, BellIcon, useBellTone } from "@/components/ui/alert-bell";
import { Chevron } from "@/components/ui/chevron";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Dialog } from "@/components/ui/dialog";
import { useListValueClass } from "@/components/ui/lookup-lists";
import { MenuLink } from "@/components/ui/menu";
import { canInProject } from "@/lib/auth/rbac";
import { isCalendarMonth } from "@/lib/day-input";
import { formatDate } from "@/lib/format";
import { app as appMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import {
  entryHasAlert,
  hiddenAlerted,
  matchesCalendarFilters,
  monthName,
  type CalendarEntry,
  type MonthGrid,
} from "../calendar";
import { nonWorkingDaysByDay, whoIsOut } from "../non-working-days";
import { plannerStartFor } from "../planner";
import type { NonWorkingDay } from "../schemas/non-working-day";
import { isClosedStatus } from "../schemas/todo-item";
import {
  CalendarFindBar,
  CalendarFindMarksProvider,
  FindHiddenNote,
  dayFindClass,
  entryFindClass,
  useCalendarFind,
  useCalendarFindMarks,
} from "./calendar-find";
import { CalendarModeSwitch } from "./calendar-mode-switch";
import { NonWorkingDayMark } from "./non-working-day-mark";
import { TimeOffBadge, WhoIsOut } from "./time-off";
import { NonWorkingDaysButton } from "./non-working-days-button";
import { TodoOccurrenceDialog } from "./todo-occurrence-dialog";
import { TodoViewBar } from "./todo-view-bar";

const C = todoItemsMessages.calendar;
const N = todoItemsMessages.nonWorkingDays;
const WEEKDAYS = todoItemsMessages.repeat.weekdays;
const SHOWN_PER_DAY = 3;

/** ‹ Today › as one joined control, and the month as a heading-weight field (the prototype). */
export const stepperClass =
  "inline-flex h-control items-stretch overflow-hidden rounded-md border border-line bg-surface";
export const stepClass =
  "flex w-8 items-center justify-center text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink";
export const todayClass =
  "border-x border-line px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-raised";
/** The row's one filled button, in the same 32 px, small-text scale as the controls beside it. */
export const newButtonClass =
  "inline-flex h-control shrink-0 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium whitespace-nowrap text-on-primary shadow-sm transition-colors duration-(--duration-fast) hover:bg-primary-hover";
const monthField =
  "h-control rounded-md border border-transparent bg-transparent px-1.5 text-sm font-semibold tabular-nums text-ink hover:border-line";

function groupByDay(entries: readonly CalendarEntry[]): Map<string, CalendarEntry[]> {
  const byDay = new Map<string, CalendarEntry[]>();
  for (const entry of entries) {
    const list = byDay.get(entry.day);
    if (list) list.push(entry);
    else byDay.set(entry.day, [entry]);
  }
  return byDay;
}

function AddOnDay({ day, onAdd }: { day: string; onAdd: (day: string) => void }) {
  return (
    <button
      type="button"
      aria-label={C.addOn(formatDate(day))}
      data-testid="calendar-add"
      data-day={day}
      onClick={() => onAdd(day)}
      className="inline-flex min-h-control min-w-control items-center justify-center rounded text-base text-ink-muted hover:bg-surface-raised hover:text-ink md:min-h-6 md:min-w-6"
    >
      <span aria-hidden="true">+</span>
    </button>
  );
}

const iconButtonShape =
  "inline-flex min-h-control min-w-control shrink-0 items-center justify-center rounded hover:bg-surface-raised md:min-h-6 md:min-w-6";
const iconButton = `${iconButtonShape} text-ink-muted hover:text-ink`;

function PlanOnDay({ day, onPlan }: { day: string; onPlan: (day: string) => void }) {
  return (
    <button
      type="button"
      aria-label={C.planOn(formatDate(day))}
      title={C.planOn(formatDate(day))}
      data-testid="calendar-plan"
      data-day={day}
      onClick={() => onPlan(day)}
      className={iconButton}
    >
      <svg
        viewBox="0 0 16 16"
        className="size-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 4.5V8l2.5 1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function AlertOnEntry({
  entry,
  onAlert,
}: {
  entry: CalendarEntry;
  onAlert: (entry: CalendarEntry) => void;
}) {
  const alertSet = entryHasAlert(entry);
  const tone = useBellTone(alertSet ? [entry.todo.todoItemId] : []);
  const title = entry.todo.title ?? appMessages.untitled;
  const label = (tone === "missed" ? C.alertMissed : tone === "set" ? C.alertSet : C.alertOn)(
    title,
    formatDate(entry.day),
  );
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid="calendar-alert"
      data-key={entry.key}
      data-alert-set={alertSet || undefined}
      data-tone={tone}
      onClick={() => onAlert(entry)}
      className={`${iconButtonShape} ${BELL_TONES[tone].ink} ${tone === "idle" ? "hover:text-ink" : ""}`}
    >
      <BellIcon filled={alertSet} className="size-3.5" />
    </button>
  );
}

function EntryButton({
  entry,
  onOpen,
  showNote = false,
}: {
  entry: CalendarEntry;
  onOpen: (entry: CalendarEntry) => void;
  showNote?: boolean;
}) {
  const title = entry.todo.title ?? appMessages.untitled;
  const skipped = entry.occurrence?.isSkipped ?? false;
  const done = skipped || isClosedStatus(entry.status);
  const statusClass = useListValueClass("todo-item.status");
  const mark = useCalendarFindMarks().entry(entry.key);
  return (
    <button
      type="button"
      title={entry.todo.noteLine ? `${title} — ${entry.todo.noteLine}` : title}
      data-testid="calendar-entry"
      data-key={entry.key}
      data-status={entry.status ?? ""}
      data-find={mark === "none" ? undefined : mark}
      aria-current={mark === "current" || undefined}
      onClick={() => onOpen(entry)}
      className={`flex min-h-control w-full items-center gap-1 rounded border px-1 text-left text-xs hover:opacity-80 md:min-h-6 ${skipped ? statusClass(null) : statusClass(entry.status)} ${done ? "line-through" : ""} ${entryFindClass(mark)}`}
    >
      {entry.time ? <span className="shrink-0 tabular-nums">{entry.time}</span> : null}
      <span className="truncate">{title}</span>
      {showNote && entry.todo.noteLine ? (
        <span className="truncate text-ink-muted" data-testid="calendar-entry-note">
          {entry.todo.noteLine}
        </span>
      ) : null}
      {skipped ? <span className="sr-only">{C.skipped}</span> : null}
    </button>
  );
}

function DayEntries({
  day,
  byDay,
  onOpen,
  onAlert,
  onMore,
  limit = SHOWN_PER_DAY,
  showNote = false,
}: {
  day: string;
  byDay: Map<string, CalendarEntry[]>;
  onOpen: (entry: CalendarEntry) => void;
  onAlert: (entry: CalendarEntry) => void;
  onMore?: (day: string) => void;
  limit?: number;
  showNote?: boolean;
}) {
  const marks = useCalendarFindMarks();
  const all = byDay.get(day) ?? [];
  const hidden = hiddenAlerted(all, limit);
  const hiddenTone = useBellTone(hidden);
  if (all.length === 0) return null;
  const shown = all.slice(0, limit);
  const hiddenCount = all.length - shown.length;
  const hiddenAlerts = hidden.length;
  return (
    <ul className="mt-1 flex flex-col gap-0.5">
      {shown.map((entry) => (
        <li key={entry.key} className="flex items-center gap-0.5">
          <div className="min-w-0 flex-1">
            <EntryButton entry={entry} onOpen={onOpen} showNote={showNote} />
            <TimeOffBadge
              personId={entry.todo.assigneePersonId}
              day={entry.day}
              className="ml-1 text-[0.65rem]"
            />
            {entry.pushedFrom ? (
              <p
                className="px-1 text-[0.65rem] leading-tight text-ink-muted"
                data-testid="calendar-moved"
              >
                {N.movedFrom(formatDate(entry.pushedFrom))}
              </p>
            ) : null}
          </div>
          {canInProject(entry.todo.actorAccess, "todo-alerts:create") ? (
            <AlertOnEntry entry={entry} onAlert={onAlert} />
          ) : null}
        </li>
      ))}
      {onMore && all.length > shown.length ? (
        <li>
          <button
            type="button"
            data-testid="calendar-more"
            data-find={marks.currentHiddenOn(day) ? "current" : undefined}
            data-hidden-alerts={hiddenAlerts > 0 ? hiddenAlerts : undefined}
            title={hiddenAlerts > 0 ? C.moreWithAlerts(hiddenCount, hiddenAlerts) : undefined}
            onClick={() => onMore(day)}
            className={`min-h-control w-full rounded px-1 text-left text-xs font-medium text-accent hover:bg-surface-raised md:min-h-6 ${entryFindClass(marks.currentHiddenOn(day) ? "current" : "none")}`}
          >
            {hiddenAlerts > 0 ? (
              <>
                <span aria-hidden="true" className="inline-flex items-center gap-1">
                  {C.more(hiddenCount)}
                  <span className={BELL_TONES[hiddenTone].ink} data-tone={hiddenTone}>
                    <BellIcon filled className="size-3.5" />
                  </span>
                </span>
                <span className="sr-only">{C.moreWithAlerts(hiddenCount, hiddenAlerts)}</span>
              </>
            ) : (
              C.more(hiddenCount)
            )}
            <FindHiddenNote day={day} />
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * The to-do calendar: a Monday-first month grid, an agenda of the month's days at phone width.
 * A day shows three entries, then "+N more", which lists the whole day.
 */
export function TodoCalendar({
  month,
  grid,
  today,
  entries: allEntries,
  cut,
  nonWorkingDays,
  canSetHoliday = false,
  projectFilterOptions,
  canAdd = false,
  switchable = true,
  exportPath,
}: {
  /** "YYYY-MM". */
  month: string;
  grid: MonthGrid;
  /** "YYYY-MM-DD". */
  today: string;
  entries: readonly CalendarEntry[];
  /** How many series were cut short in this window. */
  cut: number;
  /** Vacation days, days off and statutory holidays in the window: markers, not entries. */
  nonWorkingDays: readonly NonWorkingDay[];
  /** Administrators set the statutory holidays everyone sees; everyone marks their own days. */
  canSetHoliday?: boolean;
  /** /todo's project filter; omitted on a project page. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  /** Offers "New to-do" and a "+" on each day, which starts the to-do on that day. */
  canAdd?: boolean;
  /** False on a page that is only the calendar: no switch back to the list. */
  switchable?: boolean;
  /**
   * The .ics route the month downloads from (ADR-0086 §2.1). The calendar is also shown at "/" and
   * at a project's Calendar page, so the route is named, not derived from the page's path.
   */
  exportPath: string;
}) {
  const { searchParams, update } = useListUrlState({ keepScroll: true });
  const addOn = (day: string | null) => update({ id: "new", day });
  const filters = {
    q: searchParams.get("q"),
    status: searchParams.get("status"),
    priority: searchParams.get("priority"),
  };
  const entries = allEntries.filter((entry) => matchesCalendarFilters(entry, filters));
  const [openDay, setOpenDay] = useState<string | null>(null);
  const find = useCalendarFind({
    entries,
    month,
    shownPerDay: SHOWN_PER_DAY,
    onShowDay: setOpenDay,
  });
  const [occurrence, setOccurrence] = useState<CalendarEntry | null>(null);
  const byDay = groupByDay(entries);
  const notWorked = nonWorkingDaysByDay(nonWorkingDays, grid.window);
  const out = whoIsOut(nonWorkingDays, grid.window);
  const inMonth = (day: string) => day.startsWith(month);
  const openSeries = (entry: CalendarEntry) => {
    setOccurrence(null);
    update({ id: String(entry.todo.todoItemId) });
  };
  const open = (entry: CalendarEntry) => {
    setOpenDay(null);
    if (entry.occurrence) setOccurrence(entry);
    else openSeries(entry);
  };
  const setAlert = (entry: CalendarEntry) => {
    setOpenDay(null);
    update({ id: String(entry.todo.todoItemId), alert: entry.day });
  };
  const plan = (day: string) => update({ view: "planner", month: null, days: day });
  const canAddOn = (day: string) => canAdd && day >= today;
  const weeks = Array.from({ length: 6 }, (_, w) => grid.days.slice(w * 7, w * 7 + 7));
  const agenda = grid.days.flatMap((day, i) =>
    inMonth(day) && (byDay.has(day) || notWorked.has(day))
      ? [{ day, weekday: WEEKDAYS[i % 7] }]
      : [],
  );

  return (
    <CalendarFindMarksProvider marks={find.marks}>
      <div className="flex flex-col gap-3" data-testid="todo-calendar">
        <TodoViewBar
          view="calendar"
          projectFilterOptions={projectFilterOptions}
          switchable={switchable}
          more={
            <>
              {canAdd ? (
                <NonWorkingDaysButton
                  asMenuItem
                  testId="calendar-days-off"
                  month={month}
                  canSetHoliday={canSetHoliday}
                  days={nonWorkingDays}
                />
              ) : null}
              <CalendarExportLink month={month} path={exportPath} />
            </>
          }
        />
        <div
          className="flex flex-wrap items-center justify-between gap-2"
          data-testid="calendar-header"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className={stepperClass}>
              <button
                type="button"
                aria-label={C.previous}
                data-testid="calendar-previous"
                onClick={() => update({ month: grid.previous })}
                className={stepClass}
              >
                <Chevron direction="left" size={16} />
              </button>
              <button
                type="button"
                data-testid="calendar-today"
                onClick={() => update({ month: null })}
                className={todayClass}
              >
                {C.today}
              </button>
              <button
                type="button"
                aria-label={C.next}
                data-testid="calendar-next"
                onClick={() => update({ month: grid.next })}
                className={stepClass}
              >
                <Chevron direction="right" size={16} />
              </button>
            </div>
            <h2
              data-testid="calendar-month-name"
              className="min-w-32 text-base font-semibold whitespace-nowrap text-ink"
            >
              {monthName(month)}
            </h2>
            <input
              type="month"
              aria-label={C.goToMonth}
              data-testid="calendar-month"
              key={month}
              defaultValue={month}
              onChange={(event) => {
                const next = event.target.value;
                if (isCalendarMonth(next)) update({ month: next });
              }}
              className={monthField}
            />
            <span aria-live="polite" className="sr-only">
              {monthName(month)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CalendarModeSwitch mode="month" day={plannerStartFor(month, today)} />
            {canAdd ? (
              <button
                type="button"
                data-testid="calendar-new"
                onClick={() => addOn(null)}
                className={newButtonClass}
              >
                {todoItemsMessages.newTodoItem}
              </button>
            ) : null}
          </div>
        </div>

        {find.open ? (
          <CalendarFindBar
            find={find}
            monthLabel={monthName(month)}
            onPreviousMonth={() => update({ month: grid.previous })}
            onNextMonth={() => update({ month: grid.next })}
          />
        ) : null}

        {cut > 0 ? (
          <p role="status" className="text-sm text-warning">
            {C.cut}
          </p>
        ) : null}
        {agenda.length === 0 ? (
          <p className="text-sm text-ink-muted" data-testid="calendar-empty">
            {C.empty}
          </p>
        ) : null}

        <table className="hidden w-full table-fixed border-collapse md:table" aria-label={month}>
          <thead>
            <tr>
              {WEEKDAYS.map((weekday) => (
                <th key={weekday} scope="col" className="py-1 text-xs font-medium text-ink-muted">
                  {weekday}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((day) => (
                  <td
                    key={day}
                    data-testid="calendar-day"
                    data-day={day}
                    className={`h-28 border border-line p-1 align-top ${inMonth(day) ? "bg-surface" : "bg-surface-sunken"} ${dayFindClass(find.marks.day(day))}`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        aria-current={day === today ? "date" : undefined}
                        className={`inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums ${day === today ? "bg-accent-soft font-semibold text-accent" : inMonth(day) ? "text-ink" : "text-ink-muted"}`}
                      >
                        <span aria-hidden="true">{Number(day.slice(8))}</span>
                        <span className="sr-only">{formatDate(day)}</span>
                      </span>
                      <div className="flex items-center">
                        <PlanOnDay day={day} onPlan={plan} />
                        {canAddOn(day) ? <AddOnDay day={day} onAdd={addOn} /> : null}
                      </div>
                    </div>
                    {(notWorked.get(day) ?? []).map((marked) => (
                      <NonWorkingDayMark key={marked.nonWorkingDayId} day={marked} />
                    ))}
                    <WhoIsOut out={out.get(day)} />
                    <DayEntries
                      day={day}
                      byDay={byDay}
                      onOpen={open}
                      onAlert={setAlert}
                      onMore={setOpenDay}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

        <ol className="flex flex-col gap-3 md:hidden" data-testid="calendar-agenda">
          {agenda.map(({ day, weekday }) => (
            <li
              key={day}
              data-day={day}
              className={`rounded-md border border-line p-2 ${dayFindClass(find.marks.day(day))}`}
            >
              <div className="flex items-center justify-between">
                <p
                  aria-current={day === today ? "date" : undefined}
                  className={`text-sm font-semibold ${day === today ? "text-accent" : "text-ink"}`}
                >
                  {weekday} {formatDate(day)}
                </p>
                <div className="flex items-center">
                  <PlanOnDay day={day} onPlan={plan} />
                  {canAddOn(day) ? <AddOnDay day={day} onAdd={addOn} /> : null}
                </div>
              </div>
              {(notWorked.get(day) ?? []).map((marked) => (
                <NonWorkingDayMark key={marked.nonWorkingDayId} day={marked} />
              ))}
              <WhoIsOut out={out.get(day)} />
              <DayEntries
                day={day}
                byDay={byDay}
                onOpen={open}
                onAlert={setAlert}
                onMore={setOpenDay}
              />
            </li>
          ))}
        </ol>

        <Dialog
          open={openDay !== null}
          onOpenChange={(isOpen) => {
            if (!isOpen) setOpenDay(null);
          }}
          title={openDay ? C.dayTitle(formatDate(openDay)) : ""}
        >
          {openDay ? (
            <DayEntries
              day={openDay}
              byDay={byDay}
              onOpen={open}
              onAlert={setAlert}
              limit={Infinity}
              showNote
            />
          ) : null}
        </Dialog>
        <TodoOccurrenceDialog
          entry={occurrence}
          onClose={() => setOccurrence(null)}
          onSeries={openSeries}
        />
      </div>
    </CalendarFindMarksProvider>
  );
}

/** The month shown as an iCalendar file (ADR-0086 §2.1), under the same project filter. */
function CalendarExportLink({ month, path }: { month: string; path: string }) {
  const { searchParams } = useListUrlState();
  const query = new URLSearchParams({ month });
  const project = searchParams.get("project");
  if (project) query.set("project", project);
  return (
    <MenuLink href={`${path}?${query.toString()}`} download testId="calendar-export-ics">
      {C.exportIcs}
    </MenuLink>
  );
}
