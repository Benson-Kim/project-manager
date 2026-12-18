"use client";

import { usePathname, useRouter } from "next/navigation";
import type { WithRowVer } from "@/components/shell/use-drawing-save";
import { BinIcon } from "@/components/ui/action-icons";
import { Dialog } from "@/components/ui/dialog";
import { DeleteRecordDialog, useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher } from "@/components/ui/record-switcher";
import { actions as actionsMessages, rowActions } from "@/lib/messages/common";
import { bpmn as bpmnMessages } from "@/lib/messages/diagrams";
import { deleteDiagramAction } from "../actions";
import type { DiagramSummary } from "../schemas/bpmn";
import { DiagramForm } from "./diagram-form";

const M = bpmnMessages;

/** Switches between the project's diagrams; New, Rename and Delete sit beside the name. */
export function DiagramMenu({
  projectId,
  diagrams,
  current,
  can,
  withRowVer,
}: {
  projectId: number;
  diagrams: readonly DiagramSummary[];
  current: { BpmnDiagramId: number; Name: string };
  can: { create: boolean; update: boolean; delete: boolean };
  withRowVer: WithRowVer;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { show, close, dialog } = useRecordDialogs<"new" | "rename" | "delete">();

  return (
    <>
      <RecordSwitcher
        label={M.diagrams}
        testId="bpmn-diagram-menu"
        itemTestId="bpmn-diagram-item"
        current={{ id: current.BpmnDiagramId, name: current.Name }}
        records={diagrams.map((each) => ({
          id: each.BpmnDiagramId,
          name: each.Name,
          href: `${pathname}?diagram=${each.BpmnDiagramId}`,
        }))}
        actions={[
          {
            id: "new",
            label: rowActions.new,
            name: M.newDiagram,
            testId: "bpmn-diagram-new",
            hidden: !can.create,
            run: () => show("new"),
          },
          {
            id: "rename",
            label: rowActions.rename,
            name: rowActions.of(rowActions.rename, M.entity, current.Name),
            testId: "bpmn-diagram-rename",
            hidden: !can.update,
            run: () => show("rename"),
          },
          {
            id: "delete",
            label: actionsMessages.delete,
            name: rowActions.of(actionsMessages.delete, M.entity, current.Name),
            icon: <BinIcon />,
            tone: "danger",
            testId: "bpmn-diagram-delete",
            hidden: !can.delete,
            run: () => show("delete"),
          },
        ]}
      />
      <Dialog {...dialog("new")} title={M.newDiagram}>
        <DiagramForm projectId={projectId} onDone={close} />
      </Dialog>
      <Dialog {...dialog("rename")} title={M.renameDiagram}>
        <DiagramForm
          projectId={projectId}
          rename={{ diagramId: current.BpmnDiagramId, name: current.Name, withRowVer }}
          onDone={close}
        />
      </Dialog>
      <DeleteRecordDialog
        {...dialog("delete")}
        entity={M.entity}
        name={current.Name}
        body={M.deleteBody}
        onDelete={() =>
          withRowVer((rowVer) => deleteDiagramAction({ diagramId: current.BpmnDiagramId, rowVer }))
        }
        onDeleted={() => router.push(pathname)}
      />
    </>
  );
}
