"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { Badge } from "@/components/ui/badge";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { usePointerDrag } from "@/components/ui/drag/use-pointer-drag";
import { Input } from "@/components/ui/form/inputs";
import {
  KanbanLanes,
  kanbanReveal,
  kanbanTitleClass,
  type LaneTone,
} from "@/components/ui/kanban/kanban-lanes";
import { useLookupLists } from "@/components/ui/lookup-lists";
import { Menu, MenuButton, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { rowAllows } from "@/lib/auth/actor-access";
import { notifySaved } from "@/lib/cross-window";
import { formatDate } from "@/lib/format";
import { localWallClock } from "@/lib/local-time";
import { optionColor } from "@/lib/lookup-lists";
import {
  app as appMessages,
  errors as errorsMessages,
  feedback as feedbackMessages,
} from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { createTodoItemAction, updateTodoItemAction } from "../actions";
import { boardColumns, NO_STATUS } from "../board";
import {
  DEFAULT_DUE_SOON_DAYS,
  isApproachingDeadline,
  isOverdue,
  listedDates,
  type TodoItemListRow,
} from "../schemas/todo-item";
import { todoItemFormValues } from "../schemas/todo-item-form";
import { occupiedDay, TimeOffBadge } from "./time-off";
import { TodoExportMenuItem, TodoTypeMenuItems } from "./todo-toolbar";
import { TodoAlertBell } from "./todo-alert-bell";
import { TodoViewBar } from "./todo-view-bar";

const B = todoItemsMessages.board;
type Row = TodoItemListRow;
const canEditRow = rowAllows("todo-items:update");
const DOING: readonly LaneTone[] = ["blue", "orange", "purple"];

/** The lane colours of the Kanban boards: not started grey, done green, the rest in between. */
function laneTones(statuses: readonly string[]): LaneTone[] {
  let doing = 0;
  return statuses.map((s) =>
    s === "Completed"
      ? "green"
      : s === "Not Started" || s === "Cancelled" || s === NO_STATUS
        ? "gray"
        : DOING[doing++ % DOING.length],
  );
}

/**
 * The to-do board (prototype BoardView) on the Kanban boards' own lanes: one lane per status in
 * the managed Status list, in its order, plus "No status" and any retired status still on a
 * to-do. A card is dragged to another lane (or moved from its menu, for the keyboard) and saved
 * through the same update action as the list's Status cell. Each lane has its own quick add.
 */
export function TodoBoard({
  rows,
  projectId,
  canCreate,
  dueSoonDays = DEFAULT_DUE_SOON_DAYS,
  projectFilterOptions,
  truncated,
}: {
  rows: Row[];
  /** The project page's project, or null on /todo (a quick add there is personal). */
  projectId: number | null;
  canCreate: boolean;
  dueSoonDays?: number;
  projectFilterOptions?: readonly { id: number; name: string }[];
  /** More to-dos match than the board shows. */
  truncated: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { update } = useListUrlState();
  const { lists } = useLookupLists();
  const statusList = lists["todo-item.status"];
  const priorityList = lists["todo-item.priority"];
  // Moves show at once; the refreshed rows replace them.
  const [moved, setMoved] = useState<Record<number, string>>({});
  const [shownRows, setShownRows] = useState(rows);
  if (shownRows !== rows) {
    setShownRows(rows);
    setMoved({});
  }
  const [pending, startTransition] = useTransition();

  const statusOf = (row: Row) => moved[row.TodoItemId] ?? row.Status ?? NO_STATUS;
  const columns = boardColumns(statusList?.options.map((o) => o.label) ?? [], rows.map(statusOf));
  const tones = laneTones(columns);
  const labelOf = (status: string) => (status === NO_STATUS ? B.noStatus : status);

  const move = (row: Row, status: string) => {
    if (statusOf(row) === status || !canEditRow(row)) return;
    const before = moved[row.TodoItemId];
    const revert = () =>
      setMoved((m) => {
        const next = { ...m };
        if (before === undefined) delete next[row.TodoItemId];
        else next[row.TodoItemId] = before;
        return next;
      });
    setMoved((m) => ({ ...m, [row.TodoItemId]: status }));
    startTransition(async () => {
      try {
        const result = await updateTodoItemAction({
          ...todoItemFormValues(row),
          status: status === NO_STATUS ? "" : status,
          localNow: localWallClock(),
        });
        if (result.ok) {
          announce(B.moved(row.TodoItem ?? appMessages.untitled, labelOf(status)));
          router.refresh();
          notifySaved();
        } else {
          revert();
          toast({ variant: "error", title: result.error.message });
        }
      } catch {
        revert();
        toast({ variant: "error", title: errorsMessages.INTERNAL });
      }
    });
  };

  const drag = usePointerDrag({
    enabled: !pending,
    onDrop: (drop) => {
      const row = rows.find((r) => r.TodoItemId === drop.itemId);
      if (row) move(row, drop.lane);
    },
  });

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3" data-testid="todo-board">
      <TodoViewBar
        view="board"
        projectFilterOptions={projectFilterOptions}
        more={
          <>
            <TodoTypeMenuItems />
            <MenuSeparator />
            <TodoExportMenuItem />
          </>
        }
      />
      {truncated ? <p className="text-xs text-ink-muted">{B.truncated}</p> : null}
      <KanbanLanes
        pending={pending}
        drag={drag}
        items={rows}
        idOf={(row) => row.TodoItemId}
        laneOf={statusOf}
        preview={(items, drop) =>
          items.some((r) => r.TodoItemId === drop.itemId && statusOf(r) !== drop.lane)
            ? items.map((r) => (r.TodoItemId === drop.itemId ? { ...r, Status: drop.lane } : r))
            : null
        }
        canDrag={canEditRow}
        dragLabel={(row) => B.moveCard(row.TodoItem ?? appMessages.untitled)}
        cardProps={(row) => ({ "data-testid": "todo-board-card", "data-id": row.TodoItemId })}
        lanes={columns.map((status, i) => ({
          key: status,
          name: labelOf(status),
          count: rows.filter((r) => statusOf(r) === status).length,
          tone: tones[i],
          testId: "todo-board-column",
          footer: canCreate ? (
            <QuickAdd projectId={projectId} status={status} label={labelOf(status)} />
          ) : null,
        }))}
        renderCard={(row) => (
          <TodoCard
            row={row}
            status={statusOf(row)}
            columns={columns}
            labelOf={labelOf}
            priorityTone={optionColor(priorityList, row.Priority)}
            dueSoonDays={dueSoonDays}
            onOpen={() => update({ id: String(row.TodoItemId) })}
            onMove={(next) => move(row, next)}
          />
        )}
      />
    </div>
  );
}

function TodoCard({
  row,
  status,
  columns,
  labelOf,
  priorityTone,
  dueSoonDays,
  onOpen,
  onMove,
}: {
  row: Row;
  status: string;
  columns: readonly string[];
  labelOf: (status: string) => string;
  priorityTone: ReturnType<typeof optionColor>;
  dueSoonDays: number;
  onOpen: () => void;
  onMove: (status: string) => void;
}) {
  const dates = listedDates(row);
  const title = row.TodoItem ?? appMessages.untitled;
  const tone = isOverdue(dates)
    ? "font-semibold text-danger"
    : isApproachingDeadline(dates, dueSoonDays)
      ? "font-semibold text-warning"
      : "text-ink-muted";
  return (
    <>
      <div className="flex items-start gap-2">
        <h3 className="m-0 min-w-0 flex-1">
          <button type="button" className={kanbanTitleClass} onClick={onOpen}>
            {title}
          </button>
        </h3>
        {canEditRow(row) ? (
          <Menu
            label={B.moveCard(title)}
            trigger="⋮"
            triggerClassName={`relative z-10 -my-1 flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface-raised hover:text-ink ${kanbanReveal}`}
          >
            {columns
              .filter((c) => c !== status)
              .map((c) => (
                <MenuButton key={c} onClick={() => onMove(c)}>
                  {B.moveToStatus(labelOf(c))}
                </MenuButton>
              ))}
          </Menu>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <Badge value={row.Priority} tone={priorityTone} />
        {row.Repeats ? (
          <span className="rounded-full border border-line px-1.5 py-0.5 text-ink-muted">
            {todoItemsMessages.repeats}
          </span>
        ) : null}
        {row.ProjectName ? <span className="text-ink-muted">{row.ProjectName}</span> : null}
        <TimeOffBadge
          personId={row.AssigneePersonId}
          day={occupiedDay({ ScheduledStart: row.ScheduledStart, DueDate: dates.DueDate })}
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1">
          <span className={tone}>{dates.DueDate ? formatDate(dates.DueDate) : B.noDue}</span>
          <TodoAlertBell todoItemId={row.TodoItemId} title={row.TodoItem} alertDay={row.AlertDay} />
        </span>
        {row.Assignee ? (
          <span
            title={row.Assignee}
            className="inline-flex size-6 items-center justify-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent"
          >
            {initials(row.Assignee)}
          </span>
        ) : null}
      </div>
    </>
  );
}

/** A to-do added straight into a lane: its title, in that status. */
function QuickAdd({
  projectId,
  status,
  label,
}: {
  projectId: number | null;
  status: string;
  label: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [pending, startTransition] = useTransition();
  const add = () => {
    const todoItem = title.trim();
    if (!todoItem) return;
    startTransition(async () => {
      try {
        const result = await createTodoItemAction({
          projectId: projectId === null ? "" : String(projectId),
          todoItem,
          status: status === NO_STATUS ? "" : status,
          localNow: localWallClock(),
        });
        if (result.ok) {
          setTitle("");
          toast({ variant: "success", title: feedbackMessages.created });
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
    <form
      className="mx-2.5 mb-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <Input
        value={title}
        disabled={pending}
        maxLength={255}
        aria-label={B.addTo(label)}
        placeholder={B.addPlaceholder}
        onChange={(event) => setTitle(event.target.value)}
        className="text-xs"
        data-testid="todo-board-add"
      />
    </form>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
