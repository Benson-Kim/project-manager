"use client";

import { usePathname, useRouter } from "next/navigation";
import type { WithRowVer } from "@/components/shell/use-drawing-save";
import { BinIcon } from "@/components/ui/action-icons";
import { Dialog } from "@/components/ui/dialog";
import { DeleteRecordDialog, useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher, type SwitcherSlots } from "@/components/ui/record-switcher";
import { actions as actionsMessages, rowActions } from "@/lib/messages/common";
import { whiteboard as whiteboardMessages } from "@/lib/messages/diagrams";
import { deleteWhiteboardAction } from "../actions";
import type { WhiteboardSummary } from "../schemas/whiteboard";
import { WhiteboardForm } from "./whiteboard-form";

const M = whiteboardMessages;

/** Switches between the project's whiteboards; New, Rename and Delete sit beside the name. */
export function WhiteboardMenu({
  projectId,
  boards,
  current,
  can,
  withRowVer,
  middle,
  end,
}: SwitcherSlots & {
  projectId: number | null;
  boards: readonly WhiteboardSummary[];
  current: { WhiteboardId: number; Name: string; RowVer: number };
  can: { create: boolean; update: boolean; delete: boolean };
  withRowVer: WithRowVer;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { show, close, dialog } = useRecordDialogs<"new" | "rename" | "delete">();

  return (
    <>
      <RecordSwitcher
        label={M.boards}
        middle={middle}
        end={end}
        testId="whiteboard-menu"
        itemTestId="whiteboard-item"
        current={{ id: current.WhiteboardId, name: current.Name }}
        records={boards.map((each) => ({
          id: each.WhiteboardId,
          name: each.Name,
          href: `${pathname}?board=${each.WhiteboardId}`,
        }))}
        onRename={can.update ? () => show("rename") : undefined}
        create={{
          id: "new",
          label: M.newBoard,
          testId: "whiteboard-new",
          hidden: !can.create,
          run: () => show("new"),
        }}
        actions={[
          {
            id: "delete",
            label: actionsMessages.delete,
            name: rowActions.of(actionsMessages.delete, M.entity, current.Name),
            icon: <BinIcon />,
            tone: "danger",
            iconOnly: true,
            testId: "whiteboard-delete",
            hidden: !can.delete,
            run: () => show("delete"),
          },
        ]}
      />
      <Dialog {...dialog("new")} title={M.newBoard}>
        <WhiteboardForm projectId={projectId} onDone={close} />
      </Dialog>
      <Dialog {...dialog("rename")} title={M.renameBoard}>
        <WhiteboardForm
          projectId={projectId}
          rename={{
            whiteboardId: current.WhiteboardId,
            name: current.Name,
            rowVer: current.RowVer,
            withRowVer,
          }}
          onDone={close}
        />
      </Dialog>
      <DeleteRecordDialog
        {...dialog("delete")}
        entity={M.entity}
        name={current.Name}
        body={projectId === null ? M.deleteBody : M.deleteProjectBoardBody}
        onDelete={() =>
          withRowVer((rowVer) =>
            deleteWhiteboardAction({ whiteboardId: current.WhiteboardId, rowVer }),
          )
        }
        onDeleted={() => router.push(pathname)}
      />
    </>
  );
}
