"use client";

import { usePathname, useRouter } from "next/navigation";
import { BinIcon } from "@/components/ui/action-icons";
import { Dialog } from "@/components/ui/dialog";
import { DeleteRecordDialog, useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher } from "@/components/ui/record-switcher";
import { checklists as checklistMessages } from "@/lib/messages/boards";
import { actions, rowActions } from "@/lib/messages/common";
import { BoardFromChecklistForm } from "@/modules/boards/components/board-from-checklist-form";
import { deleteChecklistAction } from "../actions";
import type { Checklist } from "../schemas/checklist";
import { ChecklistForm } from "./checklist-form";

const M = checklistMessages;

/** Switches between the project's checklists; what can be done to the open one sits beside its name. */
export function ChecklistMenu({
  projectId,
  checklists,
  current,
  can,
}: {
  projectId: number;
  checklists: readonly Checklist[];
  current: Checklist;
  can: { create: boolean; update: boolean; delete: boolean; makeBoard?: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { show, close, dialog } = useRecordDialogs<"new" | "rename" | "board" | "delete">();

  return (
    <>
      <RecordSwitcher
        label={M.picker}
        testId="checklist-menu"
        itemTestId="checklist-item"
        current={{ id: current.ChecklistId, name: current.Name }}
        records={checklists.map((each) => ({
          id: each.ChecklistId,
          name: each.Name,
          href: `${pathname}?checklist=${each.ChecklistId}`,
        }))}
        actions={[
          {
            id: "new",
            label: rowActions.new,
            name: M.newChecklist,
            testId: "checklist-new",
            hidden: !can.create,
            run: () => show("new"),
          },
          {
            id: "rename",
            label: rowActions.rename,
            name: rowActions.of(rowActions.rename, M.entity, current.Name),
            testId: "checklist-rename",
            hidden: !can.update,
            run: () => show("rename"),
          },
          {
            id: "board",
            label: M.makeBoard,
            testId: "checklist-board",
            hidden: !can.makeBoard,
            run: () => show("board"),
          },
          {
            id: "delete",
            label: actions.delete,
            name: rowActions.of(actions.delete, M.entity, current.Name),
            icon: <BinIcon />,
            tone: "danger",
            testId: "checklist-delete",
            hidden: !can.delete,
            run: () => show("delete"),
          },
        ]}
      />
      <Dialog {...dialog("board")} title={M.makeBoardTitle}>
        <BoardFromChecklistForm
          projectId={projectId}
          checklistId={current.ChecklistId}
          defaultName={current.Name}
          onDone={close}
        />
      </Dialog>
      <Dialog {...dialog("new")} title={M.createTitle}>
        <ChecklistForm projectId={projectId} onDone={close} />
      </Dialog>
      <Dialog {...dialog("rename")} title={M.renameTitle}>
        <ChecklistForm projectId={projectId} rename={current} onDone={close} />
      </Dialog>
      <DeleteRecordDialog
        {...dialog("delete")}
        entity={M.entity}
        name={current.Name}
        body={M.deletePrompt(current.Name)}
        onDelete={() =>
          deleteChecklistAction({ checklistId: current.ChecklistId, rowVer: current.RowVer })
        }
        onDeleted={() => router.push(pathname)}
      />
    </>
  );
}
