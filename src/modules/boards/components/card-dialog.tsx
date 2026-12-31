"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, DatePicker } from "@/components/ui/form/inputs";
import { AddingCombobox } from "@/components/ui/form/adding-combobox";
import { Combobox } from "@/components/ui/form/combobox";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { boards as boardsMessages } from "@/lib/messages/boards";
import {
  errors as errorsMessages,
  lookupLists as lookupListsMessages,
} from "@/lib/messages/common";
import { rowAllows } from "@/lib/auth/actor-access";
import { toDateInput } from "@/lib/format";
import { OPTION_COLORS } from "@/lib/lookup-lists";
import type { BoardView, BoardAssigneeRow } from "../schemas/board-view";
import type { BoardCardDetailRow, BoardCardListRow } from "../schemas/board-card";
import {
  createBoardCardInput,
  updateBoardCardInput,
  moveBoardCardInput,
} from "../schemas/board-card";
import { BOARD_CARD_TITLE_MAX, STORY_POINTS_MAX } from "../schemas/board-rules";
import { boardFormSchema } from "../schemas/board-form";
import { packageDeliverablesInput } from "../schemas/board-package";
import {
  createBoardCardAction,
  updateBoardCardAction,
  moveBoardCardAction,
  packageDeliverablesAction,
} from "../actions";
import type { ProjectOption } from "@/modules/projects/project-options";
import { buildTodoFromBoardCardAction } from "@/modules/todo-items/actions";
import { BoardForm, BoardField } from "./board-form";
import { SprintDialog } from "./sprint-dialog";
import { CardDeliverablePanel } from "./card-deliverable-panel";
import { CardRequirementPanel } from "./card-requirement-panel";
import { CardSourceSwitch, DeliverablePicker, type CardSource } from "./deliverable-source";
import { notifySaved } from "@/lib/cross-window";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import { ClientRecordAttachments } from "@/modules/file-storage/components/client-record-attachments";
const M = boardsMessages;
const U = M.ui;
export function CardDialog({
  board,
  card,
  columnId,
  assignees,
  projects,
  canEdit,
  canEditRequirements = false,
  canSetTodoAlert = false,
  onCardChange,
  onChanged,
  close,
}: {
  board: BoardView;
  card: BoardCardDetailRow | null;
  columnId: number | null;
  assignees: BoardAssigneeRow[];
  projects: ProjectOption[];
  canEdit: boolean;
  canEditRequirements?: boolean;
  canSetTodoAlert?: boolean;
  /** A section of the sheet wrote and read the card again: the sheet now edits this version. */
  onCardChange: (card: BoardCardDetailRow) => void;
  /** Something the board draws changed; it redraws once the sheet closes. */
  onChanged: () => void;
  close: () => void;
}) {
  const [source, setSource] = useState<CardSource>("card");
  const [deliverables, setDeliverables] = useState<number[]>([]);
  const rowVer = useEditRowVer(
    card?.RowVer,
    card && [
      card.Title,
      card.Notes,
      card.AssigneeUserId,
      card.DueDate,
      card.StoryPoints,
      card.Color,
    ],
  );
  const takenIds = useMemo(
    () => board.cards.flatMap((c) => (c.RequirementId === null ? [] : [c.RequirementId])),
    [board.cards],
  );
  if (!card && source === "deliverable")
    return (
      <BoardForm
        sheet
        title={U.newCard}
        close={close}
        submitDisabled={!deliverables.length}
        schema={boardFormSchema(packageDeliverablesInput, {
          boardId: board.header.BoardId,
          boardColumnId: columnId,
          boardSprintId: board.header.ActiveSprintId,
          keyDeliverableIds: deliverables,
        })}
        save={packageDeliverablesAction}
      >
        <CardSourceSwitch value={source} onChange={setSource} />
        <DeliverablePicker
          boardProjectId={board.header.ProjectId}
          projects={projects}
          selected={deliverables}
          onSelect={setDeliverables}
        />
      </BoardForm>
    );
  return (
    <BoardForm
      sheet
      title={card ? U.editCard : U.newCard}
      close={close}
      readOnly={Boolean(card) && !canEdit}
      schema={boardFormSchema(
        card ? updateBoardCardInput : createBoardCardInput,
        card
          ? { boardCardId: card.BoardCardId, rowVer }
          : {
              boardId: board.header.BoardId,
              boardColumnId: columnId,
              boardSprintId: board.header.ActiveSprintId,
            },
      )}
      save={(input) =>
        "boardCardId" in input ? updateBoardCardAction(input) : createBoardCardAction(input)
      }
    >
      {!card ? <CardSourceSwitch value={source} onChange={setSource} /> : null}
      {card ? (
        <CardRequirementPanel
          card={card}
          boardProjectId={board.header.ProjectId}
          projects={projects}
          takenIds={takenIds}
          canLink={canEdit}
          canEditRequirement={canEditRequirements}
          onCardChange={(fresh) => {
            onChanged();
            onCardChange(fresh);
          }}
        />
      ) : null}
      {card ? (
        <CardDeliverablePanel card={card} canEdit={canEditRequirements} onChanged={onChanged} />
      ) : null}
      <BoardField name="title" label={U.cardTitle}>
        <Input
          name="title"
          defaultValue={card?.Title ?? ""}
          maxLength={BOARD_CARD_TITLE_MAX}
          autoFocus
        />
      </BoardField>
      <BoardField name="notes" label={U.notes}>
        <RichTextEditor name="notes" label={U.notes} defaultValue={card?.Notes} />
      </BoardField>
      <BoardField name="assigneeUserId" label={U.assignee}>
        <Combobox
          name="assigneeUserId"
          defaultValue={String(card?.AssigneeUserId ?? "")}
          options={[
            { value: "", label: U.unassigned },
            ...assignees.map((a) => ({ value: String(a.UserId), label: a.DisplayName })),
          ]}
        />
      </BoardField>
      <BoardField name="dueDate" label={U.due}>
        <DatePicker name="dueDate" defaultValue={toDateInput(card?.DueDate)} />
      </BoardField>
      {card?.DueDate && canSetTodoAlert ? (
        <CardTodoAlert boardCardId={card.BoardCardId} dueDate={toDateInput(card.DueDate)} />
      ) : null}
      <BoardField name="storyPoints" label={U.points}>
        <Input
          name="storyPoints"
          type="number"
          min={0}
          max={STORY_POINTS_MAX}
          defaultValue={card?.StoryPoints ?? ""}
        />
      </BoardField>
      <BoardField name="color" label={U.color}>
        <Combobox
          name="color"
          defaultValue={card?.Color ?? ""}
          options={[
            { value: "", label: U.noColor },
            ...OPTION_COLORS.map((color) => ({
              value: color,
              label: lookupListsMessages.colors[color],
            })),
          ]}
        />
      </BoardField>
      {card ? (
        <ClientRecordAttachments owner="board-card" ownerId={card.BoardCardId} canEdit={canEdit} />
      ) : null}
    </BoardForm>
  );
}
/** A to-do with an alert on the card's saved due day; its sheet then sets the time. */
function CardTodoAlert({ boardCardId, dueDate }: { boardCardId: number; dueDate: string }) {
  const [todo, setTodo] = useState<{ todoItemId: number | null; existed: boolean } | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (todo !== null)
    return (
      <p role="status" className="text-sm text-ink-muted">
        {todo.todoItemId === null ? (
          U.todoAlertOthers
        ) : (
          <>
            {todo.existed ? U.todoAlertExists : U.todoAlertSet(dueDate)}{" "}
            <Link href={`/todo?id=${todo.todoItemId}`} className="text-accent">
              {U.openTodo}
            </Link>
          </>
        )}
      </p>
    );
  const set = () =>
    start(async () => {
      setError("");
      try {
        const result = await buildTodoFromBoardCardAction({ boardCardId });
        if (result.ok) {
          notifySaved();
          setTodo(result.data);
        } else setError(result.error.message);
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="secondary"
        data-testid="card-todo-alert"
        disabled={pending}
        onClick={set}
      >
        {U.setTodoAlert}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CardMoveDialog({
  board,
  card,
  close,
  onMoved,
}: {
  board: BoardView;
  card: BoardCardListRow;
  close: () => void;
  onMoved: () => void;
}) {
  const canAdd = rowAllows("boards:create")(board.header);
  return (
    <BoardForm
      title={U.move}
      close={close}
      onSaved={onMoved}
      submitLabel={U.move}
      schema={boardFormSchema(moveBoardCardInput, {
        boardCardId: card.BoardCardId,
        rowVer: card.RowVer,
        sprintSet: true,
      })}
      save={moveBoardCardAction}
    >
      <BoardField name="toColumnId" label={U.column}>
        <Combobox
          name="toColumnId"
          defaultValue={String(card.BoardColumnId)}
          options={board.columns.map((c) => ({ value: String(c.BoardColumnId), label: c.Name }))}
        />
      </BoardField>
      <BoardField name="toSprintId" label={U.sprint}>
        <AddingCombobox
          name="toSprintId"
          defaultValue={String(card.BoardSprintId ?? "")}
          options={[
            { value: "", label: M.backlog },
            ...board.sprints
              .filter((s) => s.State !== "completed")
              .map((s) => ({ value: String(s.BoardSprintId), label: s.Name })),
          ]}
          add={
            canAdd
              ? {
                  label: M.addSprint,
                  dialog: ({ name, onCreated, onClose }) => (
                    <SprintDialog
                      board={board}
                      mode="sprint"
                      initialName={name}
                      onSaved={(s) => onCreated({ value: String(s.BoardSprintId), label: s.Name })}
                      close={onClose}
                    />
                  ),
                }
              : undefined
          }
        />
      </BoardField>
    </BoardForm>
  );
}
