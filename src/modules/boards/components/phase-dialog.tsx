"use client";
import { Input, DatePicker } from "@/components/ui/form/inputs";
import { toDateInput } from "@/lib/format";
import { boards as boardsMessages } from "@/lib/messages/boards";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import type { BoardView } from "../schemas/board-view";
import {
  createBoardPhaseInput,
  updateBoardPhaseInput,
  deleteBoardPhaseInput,
  type BoardPhaseRow,
} from "../schemas/board-phase";
import { BOARD_PHASE_NAME_MAX } from "../schemas/board-rules";
import { boardFormSchema } from "../schemas/board-form";
import { createBoardPhaseAction, updateBoardPhaseAction, deleteBoardPhaseAction } from "../actions";
import { BoardForm, BoardField } from "./board-form";
import { BoardConfirm } from "./board-confirm";
const M = boardsMessages;
export function PhaseDialog({
  board,
  id,
  deleting = false,
  initialName,
  onSaved,
  close,
}: {
  board: BoardView;
  id?: number;
  deleting?: boolean;
  /** A picker's add: the name to start from, and who takes the saved phase. */
  initialName?: string;
  onSaved?: (phase: BoardPhaseRow) => void;
  close: () => void;
}) {
  const phase = board.phases.find((p) => p.BoardPhaseId === id);
  const rowVer = useEditRowVer(
    phase?.RowVer,
    phase && [phase.Name, phase.StartDate, phase.EndDate],
  );
  if (id && !phase) return null;
  if (deleting && phase)
    return (
      <BoardConfirm
        title={M.deletePhaseTitle}
        body={M.deletePhaseBody(board.sprints.filter((s) => s.BoardPhaseId === id).length)}
        schema={deleteBoardPhaseInput}
        input={{ boardPhaseId: phase.BoardPhaseId, rowVer: phase.RowVer }}
        save={deleteBoardPhaseAction}
        close={close}
      />
    );
  return (
    <BoardForm
      title={phase ? M.ui.editPhase : M.newPhase}
      close={close}
      onSaved={onSaved}
      schema={boardFormSchema(
        phase ? updateBoardPhaseInput : createBoardPhaseInput,
        phase ? { boardPhaseId: phase.BoardPhaseId, rowVer } : { boardId: board.header.BoardId },
      )}
      save={(input) =>
        "boardPhaseId" in input ? updateBoardPhaseAction(input) : createBoardPhaseAction(input)
      }
    >
      <BoardField name="name" label={M.phaseName}>
        <Input
          name="name"
          defaultValue={phase?.Name ?? initialName}
          maxLength={BOARD_PHASE_NAME_MAX}
          autoFocus
        />
      </BoardField>
      <BoardField name="startDate" label={M.ui.start}>
        <DatePicker name="startDate" defaultValue={toDateInput(phase?.StartDate)} />
      </BoardField>
      <BoardField name="endDate" label={M.ui.end}>
        <DatePicker name="endDate" defaultValue={toDateInput(phase?.EndDate)} />
      </BoardField>
    </BoardForm>
  );
}
