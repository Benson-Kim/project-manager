"use client";

import {
  app as appMessages,
  customColumns as customColumnsMessages,
  errors as errorsMessages,
  list as listMessages,
} from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { useMemo, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  customColumnSettings,
  type CustomColumnActionSet,
} from "@/components/custom-columns/custom-columns-dialog";
import { useCustomColumns } from "@/components/custom-columns/use-custom-columns";
import { Badge } from "@/components/ui/badge";
import {
  dateColumn,
  listColumn,
  projectColumn,
  textColumn,
} from "@/components/ui/data-view/columns";
import { DataView } from "@/components/ui/data-view/data-view";
import { addUndo } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { ProjectLink } from "@/components/ui/project-link";
import { EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { localWallClock } from "@/lib/local-time";
import { rowAllows } from "@/lib/auth/actor-access";
import type { ListSpace } from "@/lib/custom-columns/project-columns";
import type { ColumnLabel, RegisterColumn } from "@/lib/custom-columns/register";
import type { ListLayout } from "@/lib/list-layout";
import type { OptionColor } from "@/lib/lookup-lists";
import type { ViewMode } from "@/lib/list-params";
import { formatDate } from "@/lib/format";
import { personColumn } from "@/modules/people/components/person-cell";
import { personCellSaver, pickedPeople } from "@/modules/people/schemas/person-ref";
import type { AddNew } from "@/components/ui/form/adding-combobox";
import { useAddingProjects } from "@/modules/projects/components/project-combobox";
import type { ProjectPicker } from "@/modules/projects/project-options";
import {
  TODO_ITEM_SORT,
  DEFAULT_DUE_SOON_DAYS,
  isApproachingDeadline,
  isOverdue,
  listedDates,
  type TodoItemListRow,
  type TodoItemRow,
} from "../schemas/todo-item";
import { TODO_ASSIGNEE, todoItemFormValues } from "../schemas/todo-item-form";
import {
  createTodoItemAction,
  reorderTodoItemAction,
  updateTodoItemAction,
  deleteTodoItemAction,
} from "../actions";
import {
  clearTodoColumnLabelAction,
  createTodoChoiceAction,
  createTodoColumnAction,
  deleteTodoChoiceAction,
  deleteTodoColumnAction,
  moveTodoColumnAction,
  renameTodoChoiceAction,
  renameTodoColumnAction,
  setTodoCellAction,
  saveTodoOwnNamesAction,
  setTodoColumnKindAction,
  setTodoColumnLabelAction,
} from "../actions/columns";
import { TODO_ITEM_BUILT_IN_COLUMNS } from "../schemas/columns";
import { slotOf, slotText } from "../planner";
import { TodoCalendarButton } from "./todo-calendar-dialog";
import { MenuSeparator } from "@/components/ui/menu";
import { TodoExportMenuItem, TodoTypeMenuItems } from "./todo-toolbar";
import { TodoAlertBell } from "./todo-alert-bell";
import { TodoViewBar } from "./todo-view-bar";
import { TodoBulkActions } from "./todo-bulk-actions";
import { occupiedDay, TimeOffBadge } from "./time-off";
import { notifySaved } from "@/lib/cross-window";

type Row = TodoItemListRow;
const P = todoItemsMessages.placeholders;

const columnActions: CustomColumnActionSet = {
  setLabel: setTodoColumnLabelAction,
  clearLabel: clearTodoColumnLabelAction,
  createColumn: createTodoColumnAction,
  renameColumn: renameTodoColumnAction,
  saveOwnNames: saveTodoOwnNamesAction,
  moveColumn: moveTodoColumnAction,
  setColumnKind: setTodoColumnKindAction,
  deleteColumn: deleteTodoColumnAction,
  createChoice: createTodoChoiceAction,
  renameChoice: renameTodoChoiceAction,
  deleteChoice: deleteTodoChoiceAction,
};

/** Due-date emphasis: overdue (danger) or approaching (warning) — design tokens only. */
function dueTone(row: Row, dueSoonDays: number): string | undefined {
  if (isOverdue(listedDates(row))) return "font-semibold text-danger";
  if (isApproachingDeadline(listedDates(row), dueSoonDays)) return "font-semibold text-warning";
  return undefined;
}

/** A series' date cells show its next occurrence, so its own dates are edited in the record sheet. */
const ownDates = (row: Row) => !row.Repeats;

/** Up/down reorder buttons rendered inside the DataView card/row (list view only). */
function ReorderControls({
  row,
  rows,
  canReorder,
}: {
  row: Row;
  rows: Row[];
  canReorder: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  if (!canReorder || rows.length < 2) return null;

  const idx = rows.findIndex((r) => r.TodoItemId === row.TodoItemId);
  const isFirst = idx === 0;
  const isLast = idx === rows.length - 1;

  const move = (targetIdx: number) => {
    const target = rows[targetIdx];
    if (!target) return;
    startTransition(async () => {
      try {
        const result = await reorderTodoItemAction({
          todoItemId: row.TodoItemId,
          newSortKey: target.SortKey,
          rowVer: row.RowVer,
        });
        if (result.ok) {
          router.refresh();
          notifySaved();
        } else {
          toast({ variant: "error", title: result.error.message });
        }
      } catch {
        toast({ variant: "error", title: errorsMessages.INTERNAL });
      }
    });
  };

  return (
    <div className="ml-auto flex shrink-0" aria-label={todoItemsMessages.reorderLabel}>
      <button
        type="button"
        disabled={isFirst || pending}
        onClick={(e) => {
          e.stopPropagation();
          move(idx - 1);
        }}
        aria-label={todoItemsMessages.moveUp}
        className="flex size-control items-center justify-center rounded text-xs text-ink-muted hover:bg-surface-raised disabled:opacity-30"
      >
        ▲
      </button>
      <button
        type="button"
        disabled={isLast || pending}
        onClick={(e) => {
          e.stopPropagation();
          move(idx + 1);
        }}
        aria-label={todoItemsMessages.moveDown}
        className="flex size-control items-center justify-center rounded text-xs text-ink-muted hover:bg-surface-raised disabled:opacity-30"
      >
        ▼
      </button>
    </div>
  );
}

/** The day a list row occupies: its slot's day, else its (next) due date. */
const rowDay = (r: Row) =>
  occupiedDay({ ScheduledStart: r.ScheduledStart, DueDate: listedDates(r).DueDate });

const PILL =
  "inline-flex items-center rounded-full border border-line bg-surface-sunken px-1.5 py-0.5 text-xs font-medium text-ink-muted";

/** A series (ADR-0059): the list shows it once, marked so it is not taken for a one-off. */
function RepeatsBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`${PILL} ${className}`} data-testid="todo-repeats-badge">
      {todoItemsMessages.repeats}
    </span>
  );
}

/**
 * A to-do placed on the planner, and when it is. Under the list's Calendar header the time itself
 * is the label, as the other cells show their values; on a card, the word says what it is.
 */
function CalendarMarker({
  row,
  className = "",
  showWhen = false,
}: {
  row: Pick<Row, "ScheduledStart" | "ScheduledEnd">;
  className?: string;
  showWhen?: boolean;
}) {
  const slot = slotOf(row.ScheduledStart, row.ScheduledEnd);
  if (!slot) return null;
  const when = slotText(slot);
  // In the column: one line, the day and start time (the agreed date format); the end is in
  // the title and for screen readers, so the cell never wraps into a bubble.
  if (showWhen)
    return (
      <span
        className={`whitespace-nowrap tabular-nums ${className}`}
        title={todoItemsMessages.planner.markerTitle(when)}
        data-testid="todo-calendar-marker"
      >
        <span aria-hidden="true">{slot.start.slice(0, 16).replace("T", " ")}</span>
        <span className="sr-only">{when}</span>
      </span>
    );
  return (
    <span
      className={`${PILL} ${className}`}
      title={todoItemsMessages.planner.markerTitle(when)}
      data-testid="todo-calendar-marker"
    >
      {todoItemsMessages.planner.marker}
      <span className="sr-only">{when}</span>
    </span>
  );
}

export function buildColumns(
  rows: Row[],
  canReorder: boolean,
  projects: (ProjectPicker & { addNew?: AddNew }) | undefined,
  dueSoonDays: number,
): DataViewColumn<Row>[] {
  return [
    // /todo only: which project each to-do belongs to, editable like the other cells.
    ...(projects ? [projectColumn<Row>({ priority: 2, ...projects })] : []),
    textColumn({
      key: "TodoItem",
      header: todoItemsMessages.todoItem,
      priority: 1,
      field: "todoItem",
      value: (r) => r.TodoItem,
      placeholder: P.todoItem,
      maxLength: 255,
      clamp: true,
      render: (r) => (
        <>
          {r.TodoItem}
          {r.Repeats ? <RepeatsBadge className="ml-1.5" /> : null}
          <TimeOffBadge personId={r.AssigneePersonId} day={rowDay(r)} className="ml-1.5" />
        </>
      ),
    }),
    {
      key: "Calendar",
      header: todoItemsMessages.planner.marker,
      priority: 2,
      // The whole cell is the control, tinted on hover like its neighbours' cells; the bell, when
      // an alert is set, sits at its end.
      render: (r) => (
        <div className="-mx-3 -my-2 flex h-(--row-h) min-w-0 items-center">
          {canEditRow(r) ? (
            <TodoCalendarButton row={r} fill>
              <CalendarMarker row={r} showWhen />
            </TodoCalendarButton>
          ) : (
            <span className="flex min-w-0 flex-1 items-center px-3">
              <CalendarMarker row={r} showWhen />
            </span>
          )}
          <span className="pr-2 empty:hidden">
            <TodoAlertBell todoItemId={r.TodoItemId} title={r.TodoItem} alertDay={r.AlertDay} />
          </span>
        </div>
      ),
    },
    listColumn({
      key: "Status",
      header: todoItemsMessages.status,
      priority: 1,
      field: "status",
      list: "todo-item.status",
      value: (r) => r.Status,
      placeholder: P.status,
    }),
    personColumn(TODO_ASSIGNEE, {
      key: "Assignee",
      header: todoItemsMessages.assignee,
      priority: 2,
      placeholder: P.assignee,
      maxLength: 255,
    }),
    listColumn({
      key: "Priority",
      header: todoItemsMessages.priority,
      priority: 1,
      field: "priority",
      list: "todo-item.priority",
      value: (r) => r.Priority,
      placeholder: P.priority,
    }),
    dateColumn({
      key: "DueDate",
      header: todoItemsMessages.dueDate,
      priority: 2,
      field: "dueDate",
      value: (r) => r.DueDate,
      placeholder: P.dueDate,
      editable: ownDates,
      render: (r) => (
        <span className={dueTone(r, dueSoonDays)}>
          {formatDate(listedDates(r).DueDate) || todoItemsMessages.noDueDate}
          {isOverdue(listedDates(r)) ? (
            <span className="ml-1.5 inline-flex items-center rounded-full border border-danger bg-danger-soft px-1.5 py-0.5 text-xs font-medium text-danger">
              {todoItemsMessages.overdue}
            </span>
          ) : isApproachingDeadline(listedDates(r), dueSoonDays) ? (
            <span className="ml-1.5 inline-flex items-center rounded-full border border-warning bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning">
              {todoItemsMessages.approachingDeadline}
            </span>
          ) : null}
        </span>
      ),
    }),
    dateColumn({
      key: "StartDate",
      header: todoItemsMessages.startDate,
      priority: 3,
      field: "startDate",
      value: (r) => r.StartDate,
      placeholder: P.startDate,
      editable: ownDates,
      render: (r) => formatDate(listedDates(r).StartDate),
    }),
    // The drawer's Type (and the CSV's): a managed list, edited in place like Status.
    listColumn({
      key: "TodoType",
      header: todoItemsMessages.todoType,
      priority: 3,
      field: "todoType",
      list: "todo-item.type",
      value: (r) => r.TodoType,
      placeholder: P.todoType,
    }),
    {
      key: "Reorder",
      header: todoItemsMessages.reorderLabel,
      // The order the buttons write; sorting by it puts the list back in manual order.
      sort: "SortKey",
      priority: 2,
      render: (r) => <ReorderControls row={r} rows={rows} canReorder={canReorder} />,
    },
  ];
}

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
export const saveTodoCell = personCellSaver<Row, TodoItemRow>(
  (row) => ({ ...todoItemFormValues(row), localNow: localWallClock() }),
  updateTodoItemAction,
  { rowId: (row) => row.TodoItemId, cells: [TODO_ASSIGNEE] },
);
/** The to-do rule per row (ADR-0021): own to-dos, or every to-do of projects you manage. */
const canEditRow = rowAllows("todo-items:update");
const todoId = (row: Row) => row.TodoItemId;
const NO_COLUMNS = { create: false, update: false, delete: false };
/** Overdue to-dos colour their whole row red — before any list colour. */
const overdueTone = (row: Row): OptionColor | null => (isOverdue(listedDates(row)) ? "red" : null);

/**
 * To-do list: DataView under the shared TodoViewBar; opening a row syncs ?id=. List view is
 * a datasheet (ADR-0023): editable cells per the row's ActorAccess and a
 * new-entry row (this project's to-dos; on /todo, the project its Project cell
 * names — personal when none).
 */
export function TodoView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectId,
  columnSpace,
  projects,
  projectFilterOptions,
  canCreate,
  canReorder = false,
  dueSoonDays = DEFAULT_DUE_SOON_DAYS,
  newTodoAction,
  emptyBody,
  labels = [],
  addedColumns = [],
  canManageColumns = NO_COLUMNS,
}: {
  rows: Row[];
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  /** The project's page this list is on; null on /todo. */
  projectId: number | null;
  /** Whose column names and added columns the list shows and the Columns tool changes. */
  columnSpace?: ListSpace;
  /** /todo: the Project column (where a to-do may go, and the new-entry row's project). */
  projects?: ProjectPicker;
  /** /todo: the toolbar's project filter. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  canCreate: boolean;
  canReorder?: boolean;
  /** The user's "Due soon" window in days (Settings). */
  dueSoonDays?: number;
  newTodoAction?: React.ReactNode;
  emptyBody?: string;
  /** The renamed headings and added columns of `columnSpace`. */
  labels?: readonly ColumnLabel[];
  addedColumns?: readonly RegisterColumn[];
  canManageColumns?: { create: boolean; update: boolean; delete: boolean };
}) {
  const { searchParams, update } = useListUrlState();
  const asked = searchParams.get("view");
  const pickable = useAddingProjects(projects);
  const columns = useMemo(
    () => buildColumns(rows, canReorder, pickable, dueSoonDays),
    [rows, canReorder, pickable, dueSoonDays],
  );
  // A project's own column names replace only the headings; keys, data, sorting and saved
  // layouts stay on the stable keys (ADR-0067). Added columns go before the reorder buttons.
  const { shownColumns, saveCell } = useCustomColumns<Row>({
    columns,
    labels,
    added: addedColumns,
    canEdit: canEditRow,
    rowId: todoId,
    setCell: setTodoCellAction,
    fallback: saveTodoCell,
    before: "Reorder",
  });

  return (
    <DataView
      moduleKey="todo-items"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      rowTone={overdueTone}
      getRowId={(row) => row.TodoItemId}
      getRowLabel={(row) => row.TodoItem ?? appMessages.untitled}
      onOpen={(row) => update({ id: String(row.TodoItemId) })}
      columnSettings={
        columnSpace
          ? customColumnSettings({
              projectId: columnSpace.projectId,
              everyProject: columnSpace.everyProject,
              labels: labels,
              columns: addedColumns,
              can: canManageColumns,
              builtIns: TODO_ITEM_BUILT_IN_COLUMNS,
              actions: columnActions,
              title: customColumnsMessages.todoTitle,
            })
          : undefined
      }
      renderToolbar={(_viewToggle, tableItems, view) => (
        <TodoViewBar
          view={view}
          projectFilterOptions={projectFilterOptions}
          more={
            <>
              {tableItems}
              <MenuSeparator />
              <TodoTypeMenuItems />
              <MenuSeparator />
              <TodoExportMenuItem />
            </>
          }
        />
      )}
      renderCard={(row) => (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-ink">{row.TodoItem ?? appMessages.untitled}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge value={row.Status} />
            <Badge value={row.Priority} />
            {row.Repeats ? <RepeatsBadge /> : null}
            <CalendarMarker row={row} />
            <TimeOffBadge personId={row.AssigneePersonId} day={rowDay(row)} />
            <TodoAlertBell
              todoItemId={row.TodoItemId}
              title={row.TodoItem}
              alertDay={row.AlertDay}
            />
          </div>
          {projects && row.ProjectName ? (
            <p className="text-xs text-ink-muted">
              <ProjectLink projectId={row.ProjectId} className="text-accent">
                {row.ProjectName}
              </ProjectLink>
            </p>
          ) : null}
          {listedDates(row).DueDate ? (
            <p className={`text-xs ${dueTone(row, dueSoonDays) ?? "text-ink-muted"}`}>
              {formatDate(listedDates(row).DueDate)}
              {isOverdue(listedDates(row))
                ? ` — ${todoItemsMessages.overdue}`
                : isApproachingDeadline(listedDates(row), dueSoonDays)
                  ? ` — ${todoItemsMessages.approachingDeadline}`
                  : ""}
            </p>
          ) : null}
          {canReorder ? <ReorderControls row={row} rows={rows} canReorder={canReorder} /> : null}
        </div>
      )}
      columns={shownColumns}
      sort={TODO_ITEM_SORT}
      bulkActions={(selectedIds, clear) => (
        <TodoBulkActions rows={rows} selectedIds={selectedIds} clear={clear} />
      )}
      datasheet={{
        canEditRow,
        saveCell,
        addRow: canCreate
          ? {
              // The Project cell (on /todo) names the project; else this page's project.
              undo: addUndo(
                (row: { TodoItemId: number; RowVer: number }) => row.TodoItemId,
                (row) => deleteTodoItemAction({ todoItemId: row.TodoItemId, rowVer: row.RowVer }),
              ),
              add: (values) =>
                createTodoItemAction({
                  projectId: projectId === null ? "" : String(projectId),
                  ...pickedPeople(values, TODO_ASSIGNEE),
                  localNow: localWallClock(),
                }),
            }
          : undefined,
      }}
      empty={
        // DataView shows this instead of its toolbar: keep the bar, so the views stay a click away.
        <div className="flex flex-col gap-3">
          <TodoViewBar
            view={asked === "grid" || asked === "list" ? asked : initialView}
            projectFilterOptions={projectFilterOptions}
            more={
              <>
                <TodoTypeMenuItems />
                <MenuSeparator />
                <TodoExportMenuItem />
              </>
            }
          />
          {filtersActive ? (
            <EmptyState title={listMessages.zeroResultsTitle} body={listMessages.zeroResultsBody} />
          ) : (
            <EmptyState
              title={listMessages.emptyTitle}
              body={emptyBody ?? todoItemsMessages.emptyBody}
              action={newTodoAction}
            />
          )}
        </div>
      }
    />
  );
}
