"use client";
import { useId, useState, useTransition } from "react";
import { BinIcon, EditIcon } from "@/components/ui/action-icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/data-view/datasheet-cells";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Panel } from "@/components/ui/panel";
import { RowActions, type RowAction } from "@/components/ui/row-actions";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { rowAllows } from "@/lib/auth/actor-access";
import { formatDate } from "@/lib/format";
import { boards as boardsMessages } from "@/lib/messages/boards";
import {
  actions as actionsMessages,
  feedback as feedbackMessages,
  lookupLists as lookupListsMessages,
  rowActions,
} from "@/lib/messages/common";
import type { ProjectOption } from "@/modules/projects/project-options";
import * as actions from "../actions";
import { MAX_BOARD_COLUMNS } from "../schemas/board-rules";
import type { BoardView } from "../schemas/board-view";
import { BoardDetailsDialog } from "./board-details-dialog";
import { ColumnDialog } from "./column-dialog";
import { PhaseDialog } from "./phase-dialog";
import { SprintDialog } from "./sprint-dialog";

const M = boardsMessages;
const U = M.ui;

type Direction = "up" | "down";
type Mode = {
  kind:
    | "board"
    | "link"
    | "delete-board"
    | "column"
    | "delete-column"
    | "phase"
    | "delete-phase"
    | "sprint"
    | "delete-sprint"
    | "complete";
  id?: number;
};

/** Edit and Delete at the end of a row: an icon there, the word in ⋮. */
const editAction = (name: string, hidden: boolean, run: () => void): RowAction => ({
  id: "edit",
  label: actionsMessages.edit,
  name: `${actionsMessages.edit} ${name}`,
  icon: <EditIcon />,
  iconOnly: true,
  hidden,
  run,
});
const deleteAction = (name: string, hidden: boolean, run: () => void): RowAction => ({
  id: "delete",
  label: actionsMessages.delete,
  name: `${actionsMessages.delete} ${name}`,
  icon: <BinIcon />,
  iconOnly: true,
  tone: "danger",
  hidden,
  run,
});

const dates = (start: Date | null, end: Date | null) =>
  start || end ? `${formatDate(start)} – ${formatDate(end)}` : "";

function Row({
  name,
  detail,
  move,
  actions: offered,
}: {
  name: string;
  detail: string;
  move?: { first: boolean; last: boolean; disabled: boolean; onMove: (to: Direction) => void };
  actions: readonly RowAction[];
}) {
  return (
    <li className="flex min-h-control items-center gap-1 py-1">
      <div className="min-w-24 flex-1">
        <p className="truncate font-medium" title={name}>
          {name}
        </p>
        {detail ? <p className="text-sm text-ink-muted">{detail}</p> : null}
      </div>
      {move ? (
        <>
          <IconButton
            label={lookupListsMessages.moveUp(name)}
            disabled={move.first || move.disabled}
            onClick={() => move.onMove("up")}
          >
            <path d="M4 10l4-4 4 4" />
          </IconButton>
          <IconButton
            label={lookupListsMessages.moveDown(name)}
            disabled={move.last || move.disabled}
            onClick={() => move.onMove("down")}
          >
            <path d="M4 6l4 4 4-4" />
          </IconButton>
        </>
      ) : null}
      <RowActions actions={offered} look="row" moreLabel={rowActions.more(name)} />
    </li>
  );
}

export function BoardManagement({
  board,
  projects,
  tools,
}: {
  board: BoardView;
  projects: ProjectOption[];
  /** The bar's less-used tools, which give way to the board's own actions. */
  tools: readonly RowAction[];
}) {
  const { toast } = useToast();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const edit = rowAllows("boards:update")(board.header);
  const create = rowAllows("boards:create")(board.header);
  const remove = rowAllows("boards:delete")(board.header);
  const close = () => setMode(null);

  function run(work: () => Promise<ActionResult<unknown>>) {
    setError(null);
    start(async () => {
      const result = await work();
      if (result.ok) toast({ variant: "success", title: feedbackMessages.saved });
      else setError(result.error.message);
    });
  }

  const moveColumn = (c: BoardView["columns"][number], direction: Direction) =>
    run(() =>
      actions.moveBoardColumnAction({
        boardColumnId: c.BoardColumnId,
        rowVer: c.RowVer,
        direction,
      }),
    );
  const movePhase = (p: BoardView["phases"][number], direction: Direction) =>
    run(() =>
      actions.moveBoardPhaseAction({ boardPhaseId: p.BoardPhaseId, rowVer: p.RowVer, direction }),
    );

  return (
    <>
      <Button
        variant="secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {U.settings}
      </Button>
      <RowActions
        testId="board-actions"
        className="max-w-max grow basis-28"
        moreLabel={rowActions.more(board.header.Name)}
        actions={[
          {
            id: "column",
            label: U.newColumn,
            hidden: !create || board.columns.length >= MAX_BOARD_COLUMNS,
            run: () => setMode({ kind: "column" }),
          },
          {
            id: "phase",
            label: M.newPhase,
            hidden: !create,
            run: () => setMode({ kind: "phase" }),
          },
          {
            id: "sprint",
            label: M.newSprint,
            hidden: !create,
            run: () => setMode({ kind: "sprint" }),
          },
          {
            id: "edit",
            label: U.editBoard,
            hidden: !edit,
            run: () => setMode({ kind: "board" }),
          },
          ...tools,
          {
            id: "link",
            label: U.link,
            hidden: !remove,
            run: () => setMode({ kind: "link" }),
          },
          {
            id: "delete",
            label: U.deleteBoard,
            icon: <BinIcon />,
            tone: "danger",
            hidden: !remove,
            run: () => setMode({ kind: "delete-board" }),
          },
        ]}
      />
      <div id={panelId} hidden={!open} className="w-full" aria-busy={pending}>
        <ErrorSummary message={error} />
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel id={`${panelId}-columns`} title={M.columns}>
            <ul className="divide-y divide-line">
              {board.columns.map((c, i) => (
                <Row
                  key={c.BoardColumnId}
                  name={c.Name}
                  detail={[
                    M.defaultColumns[c.Category] === c.Name ? "" : M.defaultColumns[c.Category],
                    U.cards(c.WipCount, c.WipLimit),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  move={
                    edit
                      ? {
                          first: i === 0,
                          last: i === board.columns.length - 1,
                          disabled: pending,
                          onMove: (to) => moveColumn(c, to),
                        }
                      : undefined
                  }
                  actions={[
                    editAction(c.Name, !edit, () =>
                      setMode({ kind: "column", id: c.BoardColumnId }),
                    ),
                    deleteAction(c.Name, !remove || board.columns.length <= 1, () =>
                      setMode({ kind: "delete-column", id: c.BoardColumnId }),
                    ),
                  ]}
                />
              ))}
            </ul>
          </Panel>
          <Panel id={`${panelId}-phases`} title={M.phases}>
            {board.phases.length ? (
              <ul className="divide-y divide-line">
                {board.phases.map((p, i) => (
                  <Row
                    key={p.BoardPhaseId}
                    name={p.Name}
                    detail={dates(p.StartDate, p.EndDate)}
                    move={
                      edit
                        ? {
                            first: i === 0,
                            last: i === board.phases.length - 1,
                            disabled: pending,
                            onMove: (to) => movePhase(p, to),
                          }
                        : undefined
                    }
                    actions={[
                      editAction(p.Name, !edit, () =>
                        setMode({ kind: "phase", id: p.BoardPhaseId }),
                      ),
                      deleteAction(p.Name, !remove, () =>
                        setMode({ kind: "delete-phase", id: p.BoardPhaseId }),
                      ),
                    ]}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-muted">{U.noPhases}</p>
            )}
          </Panel>
          <Panel id={`${panelId}-sprints`} title={M.sprints}>
            {board.sprints.length ? (
              <ul className="divide-y divide-line">
                {board.sprints.map((s) => (
                  <Row
                    key={s.BoardSprintId}
                    name={s.Name}
                    detail={[
                      M.sprintStates[s.State],
                      dates(s.StartDate, s.EndDate),
                      U.cards(s.CardCount),
                      `${s.PointTotal} ${U.points}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    actions={[
                      {
                        id: "start",
                        label: M.startSprint,
                        name: `${M.startSprint}: ${s.Name}`,
                        disabled: pending,
                        hidden:
                          !edit || s.State !== "planned" || board.header.ActiveSprintId !== null,
                        run: () =>
                          run(() =>
                            actions.startBoardSprintAction({
                              boardSprintId: s.BoardSprintId,
                              rowVer: s.RowVer,
                            }),
                          ),
                      },
                      {
                        id: "complete",
                        label: M.completeSprint,
                        name: `${M.completeSprint}: ${s.Name}`,
                        hidden: !edit || s.State !== "active",
                        run: () => setMode({ kind: "complete", id: s.BoardSprintId }),
                      },
                      editAction(s.Name, !edit || s.State === "completed", () =>
                        setMode({ kind: "sprint", id: s.BoardSprintId }),
                      ),
                      deleteAction(s.Name, !remove || s.State !== "planned", () =>
                        setMode({ kind: "delete-sprint", id: s.BoardSprintId }),
                      ),
                    ]}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-muted">{U.noSprints}</p>
            )}
          </Panel>
        </div>
      </div>
      {mode?.kind === "board" || mode?.kind === "link" || mode?.kind === "delete-board" ? (
        <BoardDetailsDialog board={board} projects={projects} mode={mode.kind} close={close} />
      ) : null}
      {mode?.kind === "column" || mode?.kind === "delete-column" ? (
        <ColumnDialog
          key={mode.id ?? "new-column"}
          board={board}
          id={mode.id}
          deleting={mode.kind === "delete-column"}
          close={close}
        />
      ) : null}
      {mode?.kind === "phase" || mode?.kind === "delete-phase" ? (
        <PhaseDialog
          key={mode.id ?? "new-phase"}
          board={board}
          id={mode.id}
          deleting={mode.kind === "delete-phase"}
          close={close}
        />
      ) : null}
      {mode?.kind === "sprint" || mode?.kind === "delete-sprint" || mode?.kind === "complete" ? (
        <SprintDialog
          key={`${mode.kind}-${mode.id ?? "new"}`}
          board={board}
          id={mode.id}
          mode={mode.kind}
          close={close}
        />
      ) : null}
    </>
  );
}
