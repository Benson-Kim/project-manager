"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-styles";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { usePointerDrag } from "@/components/ui/drag/use-pointer-drag";
import { KanbanLanes, kanbanReveal, kanbanTitleClass } from "@/components/ui/kanban/kanban-lanes";
import { useLookupLists } from "@/components/ui/lookup-lists";
import { Menu, MenuButton } from "@/components/ui/menu";
import { ProjectLink } from "@/components/ui/project-link";
import { useToast } from "@/components/ui/toast";
import { AnchorSlot } from "@/modules/cross-links/components/anchor-slot";
import type { ActionResult } from "@/lib/action";
import { rowAllows } from "@/lib/auth/actor-access";
import { boards as M } from "@/lib/messages/boards";
import { actions, auth, errors, feedback } from "@/lib/messages/common";
import type { ProjectOption } from "@/modules/projects/project-options";
import { deleteBoardCardAction, moveBoardCardAction, readBoardCardAction } from "../actions";
import {
  deleteBoardCardInput,
  type BoardCardDetailRow,
  type BoardCardListRow,
} from "../schemas/board-card";
import {
  NO_KANBAN_FILTER,
  dropPlacement,
  kanbanJson,
  kanbanShows,
  kanbanStats,
  laneOrder,
  placeCard,
  columnTones,
  type CardPlacement,
  type KanbanFilter,
} from "../schemas/board-kanban";
import { cardLabel, wipState } from "../schemas/board-rules";
import type { BoardAssigneeRow, BoardView } from "../schemas/board-view";
import { BoardConfirm } from "./board-confirm";
import { BoardManagement } from "./board-management";
import { CardDialog, CardMoveDialog } from "./card-dialog";
import { KanbanCardBody, KanbanCardTags, hasCardTags } from "./kanban-card";
import { CopyJsonButton, KanbanFilterBar, KanbanStatsRow } from "./kanban-toolbar";
import { FlowDrawer } from "./flow-drawer";
import { PackageRequirementsButton } from "./package-requirements";
import { notifySaved } from "@/lib/cross-window";

const U = M.ui;

const SPRINT_TONE = { planned: "gray", active: "blue", completed: "green" } as const;
export function BoardWorkspace({
  board,
  assignees,
  projects,
  planning = false,
  canSetTodoAlert = false,
  basePath = `/boards/${board.header.BoardId}`,
  today,
}: {
  board: BoardView;
  assignees: BoardAssigneeRow[];
  projects: ProjectOption[];
  planning?: boolean;
  canSetTodoAlert?: boolean;
  basePath?: string;
  /** The viewer's day, which the flow drawer's range ends on. */
  today: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [filter, setFilter] = useState<KanbanFilter>(NO_KANBAN_FILTER);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<BoardCardDetailRow | null>(null);
  const sheetChanged = useRef(false);
  const [newColumn, setNewColumn] = useState<number | null>(null);
  const [moving, setMoving] = useState<BoardCardListRow | null>(null);
  const refocus = useRef<number | null>(null);
  const [deleting, setDeleting] = useState<BoardCardListRow | null>(null);
  const canCreate = rowAllows("boards:create")(board.header),
    canEdit = rowAllows("boards:update")(board.header),
    canDelete = rowAllows("boards:delete")(board.header);
  const busy = Boolean(editing || newColumn || deleting || moving);
  const [cards, placeOptimistic] = useOptimistic(
    board.cards,
    (current: BoardCardListRow[], placement: CardPlacement) => placeCard(current, placement),
  );
  const drag = usePointerDrag({
    enabled: canEdit && !pending && !busy,
    onDrop: (drop) => {
      const placement = dropPlacement(cards, drop, planning);
      if (
        placement &&
        laneOrder(placeCard(cards, placement), planning) !== laneOrder(cards, planning)
      )
        move(placement);
    },
  });
  const [authExpired, setAuthExpired] = useState(false);
  const dragging = drag.dragging !== null;
  useVisibleInterval(
    async () => {
      if (authExpired || document.querySelector('[role="dialog"]')) return;
      try {
        const res = await fetch("/api/auth/session", {
          credentials: "include",
          cache: "no-store",
        });
        if (res.status === 401) {
          setAuthExpired(true);
          toast({
            variant: "warning",
            persist: true,
            title: errors.UNAUTHENTICATED,
            action: { label: auth.signIn, onAction: () => router.push("/login?reason=expired") },
          });
          return;
        }
        if (res.ok) {
          const session = (await res.json().catch(() => null)) as { user?: unknown } | null;
          if (!session?.user) {
            setAuthExpired(true);
            toast({
              variant: "warning",
              persist: true,
              title: errors.UNAUTHENTICATED,
              action: { label: auth.signIn, onAction: () => router.push("/login?reason=expired") },
            });
            return;
          }
        }
      } catch {
        return;
      }
      router.refresh();
    },
    20_000,
    { enabled: !(authExpired || busy || pending || dragging), pauseOnOffline: true },
  );
  function run(operation: () => Promise<ActionResult<unknown>>, notify = true, didWrite = true) {
    setError("");
    start(async () => {
      try {
        const result = await operation();
        if (!result.ok) setError(result.error.message);
        else {
          if (didWrite) notifySaved();
          if (notify) toast({ variant: "success", title: feedback.saved });
        }
      } catch {
        setError(errors.INTERNAL);
      }
    });
  }
  /** The card shows in its new place at once; the server's answer replaces it, or puts it back. */
  function move(placement: CardPlacement) {
    const card = cards.find((c) => c.BoardCardId === placement.cardId);
    if (!card) return;
    run(() => {
      placeOptimistic(placement);
      return moveBoardCardAction({
        boardCardId: card.BoardCardId,
        rowVer: card.RowVer,
        toColumnId: placement.columnId,
        toSprintId: planning ? placement.sprintId : undefined,
        sprintSet: planning,
        beforeCardId: placement.beforeId,
      });
    });
  }
  function reorder(card: BoardCardListRow, offset: number) {
    const peers = cards.filter(
      (c) => c.BoardColumnId === card.BoardColumnId && c.BoardSprintId === card.BoardSprintId,
    );
    const index = peers.findIndex((c) => c.BoardCardId === card.BoardCardId);
    if (index + offset < 0 || index + offset >= peers.length) return;
    refocus.current = card.BoardCardId;
    move({
      cardId: card.BoardCardId,
      columnId: card.BoardColumnId,
      sprintId: card.BoardSprintId,
      beforeId: offset < 0 ? peers[index - 1]?.BoardCardId : peers[index + 2]?.BoardCardId,
    });
  }
  function open(card: BoardCardListRow) {
    run(
      async () => {
        const result = await readBoardCardAction({ boardCardId: card.BoardCardId });
        if (result.ok) setEditing(result.data);
        return result;
      },
      false,
      false,
    );
  }
  const columnTone = columnTones(board.columns.map((c) => c.Category));
  const lanes = planning
    ? [
        {
          id: null,
          name: M.backlog,
          limit: null,
          count: board.header.BacklogCount,
          tone: "gray" as const,
        },
        ...board.sprints.map((s) => ({
          id: s.BoardSprintId,
          name: `${s.Name} · ${M.sprintStates[s.State]}`,
          limit: null,
          count: s.CardCount,
          tone: SPRINT_TONE[s.State],
        })),
      ]
    : board.columns.map((c, i) => ({
        id: c.BoardColumnId,
        name: c.Name,
        limit: c.WipLimit,
        count: c.WipCount,
        tone: columnTone[i],
      }));
  const assigneeNames = useMemo(
    () => new Map(assignees.map((a) => [a.UserId, a.DisplayName])),
    [assignees],
  );
  const shownCards = useMemo(
    () => cards.filter((card) => kanbanShows(card, filter)),
    [cards, filter],
  );
  const laneKey = (id: number | null) => (id === null ? "backlog" : String(id));
  const laneRef = useRef<HTMLDivElement>(null);
  /** A card moved from its menu leaves the page when it moves, so its menu takes focus again. */
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    if (!document.activeElement || document.activeElement === document.body)
      laneRef.current
        ?.querySelector<HTMLElement>(`[data-drag-item="${id}"] [aria-haspopup="menu"]`)
        ?.focus();
    if (!pending) refocus.current = null;
  }, [cards, pending]);
  const topPriority = useLookupLists().lists["key-deliverable.priority"]?.options[0]?.label ?? null;
  const stats = useMemo(() => kanbanStats(board.cards, topPriority), [board.cards, topPriority]);
  const json = () =>
    kanbanJson(shownCards, {
      columns: new Map(board.columns.map((c) => [c.BoardColumnId, c.Name])),
      sprints: new Map(board.sprints.map((s) => [s.BoardSprintId, s.Name])),
      assignees: assigneeNames,
    });
  return (
    <section className="flex min-w-0 flex-1 flex-col gap-3">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{board.header.Name}</h1>
        <p className="text-sm text-ink-muted">
          <ProjectLink projectId={board.header.ProjectId} className="text-accent">
            {board.header.ProjectName ?? M.noProject}
          </ProjectLink>
        </p>
        <nav
          aria-label={U.views}
          className="ml-auto flex gap-0.5 self-center rounded-md border border-line p-0.5"
        >
          <Link
            className={buttonClass(planning ? "ghost" : "secondary", "compact")}
            aria-current={!planning ? "page" : undefined}
            href={basePath}
          >
            {U.board}
          </Link>
          <Link
            className={buttonClass(planning ? "secondary" : "ghost", "compact")}
            aria-current={planning ? "page" : undefined}
            href={`${basePath}?view=plan`}
          >
            {U.plan}
          </Link>
        </nav>
      </header>
      {board.header.Description ? <p className="text-sm">{board.header.Description}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <KanbanStatsRow stats={stats} top={topPriority} />
        </div>
        {canCreate ? (
          <Button
            size="compact"
            disabled={pending}
            onClick={() => setNewColumn(board.columns[0]?.BoardColumnId ?? null)}
          >
            <span aria-hidden="true">+</span>
            {U.newCard}
          </Button>
        ) : null}
        {canCreate ? <PackageRequirementsButton board={board} projects={projects} /> : null}
        <Button
          variant="secondary"
          size="compact"
          onClick={() => router.refresh()}
          disabled={pending}
        >
          {U.refresh}
        </Button>
        <FlowDrawer boardId={board.header.BoardId} sprints={board.sprints} today={today} />
        <CopyJsonButton copyJson={json} />
        <BoardManagement board={board} projects={projects} />
      </div>
      <KanbanFilterBar
        filter={filter}
        onChange={setFilter}
        searching={Boolean(searchParams.get("q"))}
        onClearSearch={() => router.replace(planning ? `${basePath}?view=plan` : basePath)}
        shown={shownCards.length}
        search={<SearchInput compact />}
      />
      {error ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-danger">
          {error}
        </p>
      ) : null}
      <KanbanLanes
        laneRef={laneRef}
        pending={pending}
        drag={drag}
        items={shownCards}
        idOf={(card) => card.BoardCardId}
        laneOf={(card) => laneKey(planning ? card.BoardSprintId : card.BoardColumnId)}
        preview={(items, drop) => {
          const placement = dropPlacement(items, drop, planning);
          return placement ? placeCard(items, placement) : null;
        }}
        canDrag={() => canEdit}
        dragLabel={(card) => U.dragCard(cardLabel(card))}
        lanes={lanes.map((lane) => {
          const wip = wipState(lane.count, lane.limit);
          return {
            key: laneKey(lane.id),
            name: lane.name,
            count: lane.count,
            limit: lane.limit,
            full: wip === "full" || wip === "over",
            tone: lane.tone,
            footer:
              !planning && canCreate ? (
                <button
                  type="button"
                  className="mx-3 mb-2 min-h-8 cursor-pointer self-start rounded-md px-2 text-sm font-semibold text-accent hover:bg-surface-raised disabled:opacity-50"
                  disabled={pending}
                  onClick={() => setNewColumn(lane.id)}
                >
                  <span aria-hidden="true">+ </span>
                  {U.newCard}
                </button>
              ) : null,
          };
        })}
        cardProps={(card) => ({
          id: `cl-card:${card.BoardCardId}`,
          "data-cl-anchor": "subrecord",
          "data-cl-anchor-key": `card:${card.BoardCardId}`,
          "data-cl-sub-id": card.BoardCardId,
          "data-cl-anchor-label": cardLabel(card),
        })}
        renderCard={(card) => {
          const tagged = hasCardTags(card);
          const menu =
            canEdit || canDelete ? (
              <Menu
                label={U.cardActions}
                trigger="⋮"
                triggerClassName={`relative z-10 -my-1 flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface-raised hover:text-ink ${kanbanReveal}`}
              >
                <MenuButton onClick={() => open(card)}>{U.editCard}</MenuButton>
                {canEdit ? (
                  <>
                    <MenuButton onClick={() => setMoving(card)}>{U.move}</MenuButton>
                    <MenuButton onClick={() => reorder(card, -1)}>{U.up}</MenuButton>
                    <MenuButton onClick={() => reorder(card, 1)}>{U.down}</MenuButton>
                  </>
                ) : null}
                {canDelete ? (
                  <MenuButton onClick={() => setDeleting(card)}>{actions.delete}</MenuButton>
                ) : null}
              </Menu>
            ) : null;
          return (
            <>
              {tagged ? <KanbanCardTags card={card} menu={menu} /> : null}
              <div className="flex items-start gap-2">
                <h3 className="m-0 min-w-0 flex-1">
                  <button
                    type="button"
                    className={kanbanTitleClass}
                    disabled={pending}
                    onClick={() => open(card)}
                  >
                    {cardLabel(card)}
                  </button>
                </h3>
                {tagged ? null : menu}
              </div>
              <KanbanCardBody
                card={card}
                assignee={
                  card.AssigneeUserId
                    ? (assigneeNames.get(card.AssigneeUserId) ?? U.assignee)
                    : null
                }
              />
              <AnchorSlot
                anchorKind="subrecord"
                anchorKey={`card:${card.BoardCardId}`}
                subEntityId={card.BoardCardId}
                // Clear of the drag handle, which shows over the card's left edge on hover.
                className="ms-2 mt-1.5"
              />
            </>
          );
        }}
      />
      {editing || newColumn ? (
        <CardDialog
          board={board}
          card={editing}
          columnId={newColumn}
          assignees={assignees}
          projects={projects}
          canEdit={canEdit}
          canEditRequirements={rowAllows("requirements:update")(board.header)}
          canSetTodoAlert={canSetTodoAlert}
          onCardChange={setEditing}
          onChanged={() => {
            notifySaved();
            sheetChanged.current = true;
          }}
          close={() => {
            setEditing(null);
            setNewColumn(null);
            if (sheetChanged.current) router.refresh();
            sheetChanged.current = false;
          }}
        />
      ) : null}
      {moving ? (
        <CardMoveDialog
          board={board}
          card={moving}
          close={() => setMoving(null)}
          onMoved={() => {
            refocus.current = moving.BoardCardId;
          }}
        />
      ) : null}
      {deleting ? (
        <BoardConfirm
          title={U.deleteCard}
          body={U.deleteCardBody}
          schema={deleteBoardCardInput}
          input={{ boardCardId: deleting.BoardCardId, rowVer: deleting.RowVer }}
          save={deleteBoardCardAction}
          close={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
