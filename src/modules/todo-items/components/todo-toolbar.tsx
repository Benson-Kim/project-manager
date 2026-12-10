"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Select } from "@/components/ui/form/inputs";
import { Toolbar } from "@/components/ui/toolbar";
import { buttonClass } from "@/components/ui/button-styles";
import { usePathname } from "next/navigation";
import { messages } from "@/lib/messages";
import { PROJECT_OR_ACTIVITY } from "../schemas/todo-item";
import { CalendarSwitch } from "./todo-calendar";

/**
 * To-do toolbar: search + project filter (/todo only) + status filter +
 * priority filter + type filter + view toggle. On a project page the route
 * scopes it.
 */
export function TodoToolbar({
  projectFilterOptions,
  board = false,
  children,
}: {
  /** On the board: the switch leads back to the list. */
  board?: boolean;
  /** The projects of /todo's project filter; omitted on a project page. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  children?: React.ReactNode;
}) {
  const { searchParams, update } = useListUrlState();

  return (
    <Toolbar>
      <div className="flex min-w-48 flex-1">
        <SearchInput testId="todo-search" placeholder={messages.list.search} />
      </div>
      {projectFilterOptions ? <ProjectFilter options={projectFilterOptions} /> : null}

      {/* Status filter */}
      <ListFilter
        list="todo-item.status"
        param="status"
        label={messages.todoItems.status}
        allLabel={messages.todoItems.allStatuses}
        testId="filter-status"
      />

      {/* Priority filter */}
      <ListFilter
        list="todo-item.priority"
        param="priority"
        label={messages.todoItems.priority}
        allLabel={messages.todoItems.allPriorities}
        testId="filter-priority"
      />

      {/* Type filter (Project / Daily Activity / None) */}
      <label>
        <span className="sr-only">{messages.todoItems.projectOrActivity}</span>
        <Select
          name="projectOrActivity"
          data-testid="filter-type"
          value={searchParams.get("projectOrActivity") ?? ""}
          onChange={(e) => update({ projectOrActivity: e.target.value || null, page: null })}
          className="w-auto"
        >
          <option value="">{messages.todoItems.allTypes}</option>
          {PROJECT_OR_ACTIVITY.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </label>

      <ExportLink />
      <BoardSwitch on={board} />
      <CalendarSwitch on={false} />
      {/* View toggle — injected by DataView via renderToolbar */}
      {children}
    </Toolbar>
  );
}

/** List ⇄ board: the board keeps the search and filters, as the list does. */
function BoardSwitch({ on }: { on: boolean }) {
  const { update } = useListUrlState();
  return (
    <button
      type="button"
      data-testid="view-board"
      aria-pressed={on}
      onClick={() => update({ view: on ? null : "board", page: null })}
      className={`inline-flex min-h-11 items-center gap-2 rounded-md border border-line px-3 text-sm ${on ? "bg-accent-soft text-accent" : "text-ink-muted hover:bg-surface-raised"}`}
    >
      <svg
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="1.5" y="2.5" width="3.5" height="11" rx="1" />
        <rect x="6.25" y="2.5" width="3.5" height="7" rx="1" />
        <rect x="11" y="2.5" width="3.5" height="9" rx="1" />
      </svg>
      {on ? messages.todoItems.board.backToList : messages.todoItems.board.view}
    </button>
  );
}

/** The list as CSV: the same search, filters and order as the page shows. */
function ExportLink() {
  const pathname = usePathname();
  const { searchParams } = useListUrlState();
  const query = new URLSearchParams(searchParams.toString());
  for (const key of ["id", "page", "view", "print"]) query.delete(key);
  const qs = query.toString();
  return (
    <a
      href={`${pathname}/export${qs ? `?${qs}` : ""}`}
      download
      data-testid="todo-export-csv"
      className={`${buttonClass("ghost")} min-h-11 print:hidden`}
    >
      {messages.todoItems.exportCsv}
    </a>
  );
}
