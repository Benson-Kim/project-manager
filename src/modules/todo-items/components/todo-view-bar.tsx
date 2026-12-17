"use client";

import { useCallback, useEffect } from "react";
import { ListFilter } from "@/components/ui/data-view/list-filter";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { saveViewPreference } from "@/components/ui/data-view/save-view-preference";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Menu } from "@/components/ui/menu";
import { app as appMessages, list as listMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";

const V = todoItemsMessages.views;

export type TodoViewKind = "list" | "grid" | "board" | "calendar";

/** The view a to-do page's URL shows: the calendar's month and planner are both the calendar. */
export function todoViewOf(view: string | null): TodoViewKind {
  if (view === "board") return "board";
  if (view === "calendar" || view === "planner") return "calendar";
  return "list";
}

/** A compact select in the bar (32 px, the boards' tool row). */
export const barSelectClass = "h-8 min-h-8 w-auto max-w-40 shrink-0 px-2.5 text-xs";
/** A compact button in a view's own header row. */
export const barButtonClass =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-raised";

/**
 * The one header of every to-do view (the prototype's workspace card): search, project, status
 * and priority on the left; the List / Grid / Board / Calendar tabs, then the view's less-used tools
 * behind ⋮, on the right. It stays the same as the view changes, and the filters go with it, so
 * switching never moves the controls. Keys 1 to 4 switch views when not typing.
 */
export function TodoViewBar({
  view,
  projectFilterOptions,
  switchable = true,
  more,
}: {
  view: TodoViewKind;
  /** /todo's project filter; omitted on a project page, which the route scopes. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  /** False on a page that is only the calendar (the dashboard, a project's Calendar). */
  switchable?: boolean;
  /** Menu items for ⋯; none hides it. */
  more?: React.ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label={appMessages.filterAndSearch}
      data-testid="todo-view-bar"
      className="sticky top-14 z-(--z-nav) -mx-4 flex flex-wrap items-center justify-between gap-2 lg:flex-nowrap rounded-t-xl border-b border-line bg-surface px-4 py-2.5 print:hidden [:root:fullscreen_&]:top-0 [:root[data-canvas-fullscreen]_&]:top-0"
    >
      {/* One row from desktop width up in every view: the search gives way, the selects keep size.
          Narrower, the tabs go on a row of their own rather than over the selects. */}
      <div className="flex min-w-0 shrink grow basis-full flex-wrap items-center gap-2 lg:basis-0 lg:flex-nowrap">
        <SearchInput
          testId="todo-search"
          placeholder={listMessages.search}
          compact
          className="w-full min-w-0 sm:w-auto sm:min-w-28 sm:max-w-56 sm:flex-1 lg:min-w-20 xl:min-w-28"
        />
        {projectFilterOptions ? (
          <ProjectFilter options={projectFilterOptions} className={barSelectClass} />
        ) : null}
        <ListFilter
          list="todo-item.status"
          param="status"
          label={todoItemsMessages.status}
          allLabel={todoItemsMessages.allStatuses}
          testId="filter-status"
          className={barSelectClass}
        />
        <ListFilter
          list="todo-item.priority"
          param="priority"
          label={todoItemsMessages.priority}
          allLabel={todoItemsMessages.allPriorities}
          testId="filter-priority"
          className={barSelectClass}
        />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {switchable ? <ViewTabs view={view} /> : null}
        {more ? (
          <Menu
            label={V.more}
            testId="todo-more"
            triggerClassName="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink"
            trigger={
              <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
                <circle cx="8" cy="3" r="1.4" />
                <circle cx="8" cy="8" r="1.4" />
                <circle cx="8" cy="13" r="1.4" />
              </svg>
            }
          >
            {more}
          </Menu>
        ) : null}
      </div>
    </div>
  );
}

const TABS: readonly { id: TodoViewKind; label: string; key: string; icon: React.ReactNode }[] = [
  {
    id: "list",
    label: V.list,
    key: "1",
    icon: <path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" strokeLinecap="round" />,
  },
  {
    id: "grid",
    label: V.grid,
    key: "2",
    icon: (
      <>
        <rect x="1.5" y="1.5" width="5" height="5" rx="1" />
        <rect x="9.5" y="1.5" width="5" height="5" rx="1" />
        <rect x="1.5" y="9.5" width="5" height="5" rx="1" />
        <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
      </>
    ),
  },
  {
    id: "board",
    label: V.board,
    key: "3",
    icon: (
      <>
        <rect x="1.5" y="2.5" width="3.5" height="11" rx="1" />
        <rect x="6.25" y="2.5" width="3.5" height="7" rx="1" />
        <rect x="11" y="2.5" width="3.5" height="9" rx="1" />
      </>
    ),
  },
  {
    id: "calendar",
    label: V.calendar,
    key: "4",
    icon: (
      <>
        <rect x="1.5" y="2.5" width="13" height="12" rx="1.5" />
        <path d="M1.5 6.5h13M5 1v3M11 1v3" strokeLinecap="round" />
      </>
    ),
  },
];

/** The to-dos as rows or as cards: two looks of one page, so its page number is kept between them. */
const isTable = (view: TodoViewKind): view is "list" | "grid" => view === "list" || view === "grid";

/** The URL change that goes from `from` to `next`, keeping the search and filters. */
function viewChange(next: TodoViewKind, from: TodoViewKind): Record<string, string | null> {
  const leaveCalendar = { month: null, days: null };
  if (next === "calendar") return { view: "calendar", page: null };
  if (next === "board") return { view: "board", page: null, ...leaveCalendar };
  // Named, not left out: without it the page shows the look the user last chose.
  return { view: next, ...(isTable(from) ? {} : { page: null }), ...leaveCalendar };
}

function ViewTabs({ view }: { view: TodoViewKind }) {
  const { update } = useListUrlState();
  const show = useCallback(
    (next: TodoViewKind) => {
      if (next === view) return;
      update(viewChange(next, view));
      // Kept for the next visit, as the switch in the other lists does.
      if (isTable(next))
        void saveViewPreference({ moduleKey: "todo-items", viewMode: next }).catch(() => undefined);
    },
    [view, update],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      const el = event.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], [role='dialog']")) return;
      const tab = TABS.find((t) => t.key === event.key);
      if (!tab || tab.id === view) return;
      event.preventDefault();
      show(tab.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, show]);

  return (
    <div
      role="group"
      aria-label={V.label}
      className="inline-flex h-8 items-center rounded-lg border border-line bg-surface-sunken p-0.5"
    >
      {TABS.map((tab) => {
        const active = tab.id === view;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={active}
            aria-keyshortcuts={tab.key}
            title={tab.label}
            data-testid={`todo-view-${tab.id}`}
            onClick={() => show(tab.id)}
            className={`inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-(--duration-fast) ${
              active ? "bg-surface text-accent shadow-sm" : "text-ink-muted hover:text-ink"
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              className="size-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              {tab.icon}
            </svg>
            {/* Icons alone where the row is tight, still named for a screen reader. */}
            <span className="sr-only sm:not-sr-only lg:sr-only xl:not-sr-only">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
