"use client";
import { useRouter } from "next/navigation";
import { Input, Textarea, Switch } from "@/components/ui/form/inputs";
import { ProjectCombobox } from "@/modules/projects/components/project-combobox";
import { boardFlow as boardFlowMessages, boards as boardsMessages } from "@/lib/messages/boards";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import type { ProjectOption } from "@/modules/projects/project-options";
import type { BoardView } from "../schemas/board-view";
import { updateBoardInput, setBoardProjectInput, deleteBoardInput } from "../schemas/board";
import { BOARD_NAME_MAX, BOARD_DESCRIPTION_MAX } from "../schemas/board-rules";
import { boardFormSchema } from "../schemas/board-form";
import { updateBoardAction, setBoardProjectAction, deleteBoardAction } from "../actions";
import { BoardForm, BoardField } from "./board-form";
import { BoardConfirm } from "./board-confirm";
const M = boardsMessages;
export function BoardDetailsDialog({
  board,
  projects,
  mode,
  close,
}: {
  board: BoardView;
  projects: ProjectOption[];
  mode: "board" | "link" | "delete-board";
  close: () => void;
}) {
  const router = useRouter();
  const { header } = board;
  const identity = { boardId: header.BoardId, rowVer: header.RowVer };
  const linkVer = useEditRowVer(header.RowVer, header.ProjectId);
  const settingsVer = useEditRowVer(header.RowVer, [
    header.Name,
    header.Description,
    header.SyncDeliverableStatus,
  ]);
  if (mode === "delete-board")
    return (
      <BoardConfirm
        title={M.deleteTitle}
        body={M.deleteBody}
        schema={deleteBoardInput}
        input={identity}
        save={async (input) => {
          const result = await deleteBoardAction(input);
          if (result.ok)
            router.push(
              board.header.ProjectId ? `/projects/${board.header.ProjectId}/boards` : "/boards",
            );
          return result;
        }}
        close={close}
      />
    );
  if (mode === "link")
    return (
      <BoardForm
        title={M.ui.link}
        schema={boardFormSchema(setBoardProjectInput, {
          ...identity,
          rowVer: linkVer,
          removeForeignCards: false,
        })}
        save={setBoardProjectAction}
        onSaved={(updated) =>
          router.push(
            updated.ProjectId
              ? `/projects/${updated.ProjectId}/boards/${updated.BoardId}`
              : `/boards/${updated.BoardId}`,
          )
        }
        close={close}
      >
        <BoardField name="projectId" label={M.project}>
          <ProjectCombobox
            name="projectId"
            projects={projects}
            defaultValue={String(board.header.ProjectId ?? "")}
            emptyLabel={M.noProject}
          />
        </BoardField>
        <Switch name="removeForeignCards" label={M.ui.removeForeign} />
      </BoardForm>
    );
  return (
    <BoardForm
      title={M.ui.settings}
      schema={boardFormSchema(updateBoardInput, {
        ...identity,
        rowVer: settingsVer,
        syncDeliverableStatus: board.header.SyncDeliverableStatus,
      })}
      save={updateBoardAction}
      close={close}
    >
      <BoardField name="name" label={M.name}>
        <Input name="name" defaultValue={board.header.Name} maxLength={BOARD_NAME_MAX} autoFocus />
      </BoardField>
      <BoardField name="description" label={M.description}>
        <Textarea
          name="description"
          defaultValue={board.header.Description ?? ""}
          maxLength={BOARD_DESCRIPTION_MAX}
        />
      </BoardField>
      <div className="flex flex-col">
        <Switch
          name="syncDeliverableStatus"
          label={boardFlowMessages.sync.label}
          defaultChecked={board.header.SyncDeliverableStatus}
          aria-describedby="board-sync-hint"
          data-testid="board-sync-deliverable-status"
        />
        <p id="board-sync-hint" className="text-sm text-ink-muted">
          {boardFlowMessages.sync.hint}
        </p>
      </div>
    </BoardForm>
  );
}
