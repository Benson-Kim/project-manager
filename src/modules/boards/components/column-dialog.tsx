"use client";
import { useState } from "react";
import { Input } from "@/components/ui/form/inputs";
import { Combobox } from "@/components/ui/form/combobox";
import { Field } from "@/components/ui/form/field";
import { useLookupLists } from "@/components/ui/lookup-lists";
import { boardFlow as boardFlowMessages, boards as boardsMessages } from "@/lib/messages/boards";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import type { BoardView } from "../schemas/board-view";
import {
  createBoardColumnInput,
  updateBoardColumnInput,
  deleteBoardColumnInput,
} from "../schemas/board-column";
import { BOARD_COLUMN_NAME_MAX, COLUMN_CATEGORIES, WIP_LIMIT_MAX } from "../schemas/board-rules";
import { DELIVERABLE_STATUS_LIST, mappedStatusChoices } from "../schemas/board-flow";
import { boardFormSchema } from "../schemas/board-form";
import {
  createBoardColumnAction,
  updateBoardColumnAction,
  deleteBoardColumnAction,
} from "../actions";
import { BoardForm, BoardField } from "./board-form";
import { BoardConfirm } from "./board-confirm";
const M = boardsMessages;
const S = boardFlowMessages.sync;
export function ColumnDialog({
  board,
  id,
  deleting = false,
  close,
}: {
  board: BoardView;
  id?: number;
  deleting?: boolean;
  close: () => void;
}) {
  const column = board.columns.find((c) => c.BoardColumnId === id);
  const choices = board.columns.filter((c) => c.BoardColumnId !== id);
  const [target, setTarget] = useState<number | null>(choices[0]?.BoardColumnId ?? null);
  const statusList = useLookupLists().lists[DELIVERABLE_STATUS_LIST];
  const rowVer = useEditRowVer(
    column?.RowVer,
    column && [column.Name, column.Category, column.WipLimit, column.MappedDeliverableStatus],
  );
  if (id && !column) return null;
  if (deleting && column)
    return (
      <BoardConfirm
        title={M.deleteColumnTitle}
        body={M.deleteColumnBody(
          column.CardCount,
          choices.find((c) => c.BoardColumnId === target)?.Name ?? M.ui.column,
        )}
        schema={deleteBoardColumnInput}
        input={{
          boardColumnId: column.BoardColumnId,
          rowVer: column.RowVer,
          targetColumnId: target,
        }}
        save={deleteBoardColumnAction}
        close={close}
      >
        <Field name="targetColumnId" label={M.ui.column}>
          <Combobox
            name="targetColumnId"
            defaultValue={String(target ?? "")}
            options={choices.map((c) => ({ value: String(c.BoardColumnId), label: c.Name }))}
            onSelect={(option) => setTarget(option ? Number(option.value) : null)}
          />
        </Field>
      </BoardConfirm>
    );
  return (
    <BoardForm
      title={column ? M.ui.editColumn : M.ui.newColumn}
      close={close}
      schema={boardFormSchema(
        column ? updateBoardColumnInput : createBoardColumnInput,
        column
          ? { boardColumnId: column.BoardColumnId, rowVer }
          : { boardId: board.header.BoardId },
      )}
      save={(input) =>
        "boardColumnId" in input ? updateBoardColumnAction(input) : createBoardColumnAction(input)
      }
    >
      <BoardField name="name" label={M.ui.column}>
        <Input
          name="name"
          defaultValue={column?.Name}
          maxLength={BOARD_COLUMN_NAME_MAX}
          autoFocus
        />
      </BoardField>
      <BoardField name="category" label={M.ui.category}>
        <Combobox
          name="category"
          defaultValue={column?.Category ?? "todo"}
          options={COLUMN_CATEGORIES.map((category) => ({
            value: category,
            label: M.defaultColumns[category],
          }))}
        />
      </BoardField>
      <BoardField name="wipLimit" label={M.ui.limit}>
        <Input
          name="wipLimit"
          type="number"
          min={1}
          max={WIP_LIMIT_MAX}
          defaultValue={column?.WipLimit ?? ""}
        />
      </BoardField>
      {column ? (
        <div className="flex flex-col gap-1">
          <BoardField name="mappedDeliverableStatus" label={S.column}>
            <Combobox
              name="mappedDeliverableStatus"
              defaultValue={column.MappedDeliverableStatus ?? ""}
              options={[
                { value: "", label: S.columnNone },
                ...mappedStatusChoices(statusList, column.MappedDeliverableStatus).map((label) => ({
                  value: label,
                  label,
                })),
              ]}
            />
          </BoardField>
          <p className="text-sm text-ink-muted">{S.columnHint}</p>
        </div>
      ) : null}
    </BoardForm>
  );
}
