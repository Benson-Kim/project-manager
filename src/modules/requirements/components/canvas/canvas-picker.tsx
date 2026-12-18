"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BinIcon } from "@/components/ui/action-icons";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/form/inputs";
import { DeleteRecordDialog, useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher } from "@/components/ui/record-switcher";
import { actions as actionsMessages, rowActions } from "@/lib/messages/common";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { deleteCanvasAction } from "../../actions";
import { defaultWbsFor, type WbsFilter, wbsFilterParam } from "../../canvas/canvas-filter";
import type { CanvasSummary } from "../../schemas/canvas";
import { CanvasForm, type WbsOption } from "./create-canvas-form";

const M = requirementsMessages.canvas;

/** Filters the canvases by WBS item and switches between them; New, Edit and Delete sit beside the name. */
export function CanvasPicker({
  projectId,
  listed,
  current,
  filter,
  deliverableOptions,
  can,
}: {
  projectId: number;
  listed: readonly CanvasSummary[];
  current: CanvasSummary | null;
  filter: WbsFilter;
  deliverableOptions: readonly WbsOption[];
  can: { create: boolean; update: boolean; delete: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { show, close, dialog } = useRecordDialogs<"new" | "edit" | "delete">();

  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    next.delete("inspect");
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {deliverableOptions.length > 0 ? (
        <div className="w-56 max-w-full">
          <Select
            aria-label={M.wbsFilter}
            data-testid="canvas-wbs-filter"
            value={wbsFilterParam(filter) ?? ""}
            onChange={(event) =>
              router.push(hrefWith({ wbs: event.target.value || null, canvas: null }))
            }
          >
            <option value="">{M.allWbs}</option>
            <option value="unfiled">{M.unfiled}</option>
            {deliverableOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
      <RecordSwitcher
        label={M.canvases}
        testId="canvas-picker"
        itemTestId="canvas-picker-item"
        current={current ? { id: current.RequirementCanvasId, name: current.Name } : null}
        records={listed.map((each) => ({
          id: each.RequirementCanvasId,
          name: each.Name,
          href: hrefWith({ canvas: String(each.RequirementCanvasId) }),
        }))}
        actions={[
          {
            id: "new",
            label: rowActions.new,
            name: M.newCanvas,
            testId: "canvas-new",
            hidden: !can.create,
            run: () => show("new"),
          },
          {
            id: "edit",
            label: actionsMessages.edit,
            name: rowActions.of(actionsMessages.edit, M.entity, current?.Name ?? ""),
            testId: "canvas-edit",
            hidden: !current || !can.update,
            run: () => show("edit"),
          },
          {
            id: "delete",
            label: actionsMessages.delete,
            name: rowActions.of(actionsMessages.delete, M.entity, current?.Name ?? ""),
            icon: <BinIcon />,
            tone: "danger",
            testId: "canvas-delete",
            hidden: !current || !can.delete,
            run: () => show("delete"),
          },
        ]}
      />
      <Dialog {...dialog("new")} title={M.newCanvas}>
        <CanvasForm
          projectId={projectId}
          deliverableOptions={deliverableOptions}
          defaultWbsId={defaultWbsFor(filter)}
          onSaved={close}
        />
      </Dialog>
      {current ? (
        <>
          <Dialog {...dialog("edit")} title={M.editCanvas}>
            <CanvasForm
              key={`${current.RequirementCanvasId}:${current.RowVer}`}
              projectId={projectId}
              deliverableOptions={deliverableOptions}
              canvas={current}
              onSaved={close}
            />
          </Dialog>
          <DeleteRecordDialog
            {...dialog("delete")}
            entity={M.entity}
            name={current.Name}
            body={M.deleteBody}
            onDelete={() =>
              deleteCanvasAction({
                canvasId: current.RequirementCanvasId,
                rowVer: current.RowVer,
              })
            }
            onDeleted={() => router.push(hrefWith({ canvas: null }))}
          />
        </>
      ) : null}
    </div>
  );
}
