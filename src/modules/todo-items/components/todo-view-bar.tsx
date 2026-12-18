"use client";

import { useCallback, useEffect } from "react";
import { ListFilter } from "@/components/ui/data-view/list-filter";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { saveViewPreference } from "@/components/ui/data-view/save-view-preference";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { MoreMenu } from "@/components/ui/menu";
import {
  GridIcon,
  ListIcon,
  Segmented,
  SegmentIcon,
  type SegmentedOption,
} from "@/components/ui/segmented";
import { Toolbar } from "@/components/ui/toolbar";
import { list as listMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";

const V = todoItemsMessages.views;

export type TodoViewKind = "list" | "grid" | "board" | "calendar";

/** The view a to-do page's URL shows: the calendar's month and planner are both the calendar. */
export function todoViewOf(view: string | null): TodoViewKind {
  if (view === "board") return "board";
  if (view === "calendar" || view === "planner") return "calendar";
  return "list";
}

/** A button in a view's own header row. */
export const barButtonClass =
  "inline-flex h-control items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-sm font-medium text-ink transition-colors hover:bg-surface-raised";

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
  /** Menu items for ⋮; none hides it. */
  more?: React.ReactNode;
}) {
  return (
    <Toolbar testId="todo-view-bar">
      <SearchInput testId="todo-search" placeholder={listMessages.search} />
      {projectFilterOptions ? <ProjectFilter options={projectFilterOptions} /> : null}
      <ListFilter
        list="todo-item.status"
        param="status"
        label={todoItemsMessages.status}
        allLabel={todoItemsMessages.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="todo-item.priority"
        param="priority"
        label={todoItemsMessages.priority}
        allLabel={todoItemsMessages.allPriorities}
        testId="filter-priority"
      />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {switchable ? <ViewTabs view={view} /> : null}
        {more ? <MoreMenu testId="todo-more">{more}</MoreMenu> : null}
      </div>
    </Toolbar>
  );
}

const TABS: readonly (SegmentedOption<TodoViewKind> & { shortcut: string })[] = [
  { value: "list", label: V.list, shortcut: "1", icon: <ListIcon /> },
  { value: "grid", label: V.grid, shortcut: "2", icon: <GridIcon /> },
  {
    value: "board",
    label: V.board,
    shortcut: "3",
    icon: (
      <SegmentIcon>
        <rect x="1.5" y="2.5" width="3.5" height="11" rx="1" />
        <rect x="6.25" y="2.5" width="3.5" height="7" rx="1" />
        <rect x="11" y="2.5" width="3.5" height="9" rx="1" />
      </SegmentIcon>
    ),
  },
  {
    value: "calendar",
    label: V.calendar,
    shortcut: "4",
    icon: (
      <SegmentIcon>
        <rect x="1.5" y="2.5" width="13" height="12" rx="1.5" />
        <path d="M1.5 6.5h13M5 1v3M11 1v3" strokeLinecap="round" />
      </SegmentIcon>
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
      const tab = TABS.find((t) => t.shortcut === event.key);
      if (!tab || tab.value === view) return;
      event.preventDefault();
      show(tab.value);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, show]);

  return (
    <Segmented label={V.label} value={view} options={TABS} onChange={show} testId="todo-view" />
  );
}
