"use client";

import { useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Sheet } from "@/components/ui/dialog";
import { ClientRecordAttachments } from "@/modules/file-storage/components/client-record-attachments";
import { DataView } from "@/components/ui/data-view/data-view";
import {
  dateColumn,
  listColumn,
  numberColumn,
  textColumn,
} from "@/components/ui/data-view/columns";
import { addUndo, formCellSaver } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { listEmptyState } from "@/components/ui/states";

import { rowAllows } from "@/lib/auth/actor-access";
import { formatDate, toDateInput } from "@/lib/format";
import { keyDeliverables as keyDeliverablesMessages } from "@/lib/messages/wbs";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";

import {
  createKeyDeliverableAction,
  updateKeyDeliverableAction,
  deleteKeyDeliverableAction,
} from "../actions";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import {
  KEY_DELIVERABLE_SORT,
  isOverdue,
  type KeyDeliverableListRow,
  type KeyDeliverableRow,
} from "../schemas/key-deliverable";
import { deliverableFormValues } from "../schemas/key-deliverable-form";
import { todayUtc } from "../schemas/wbs";

import { DeliverableForm } from "./deliverable-form";
import { DeliverablesToolbar } from "./deliverables-toolbar";

function rowLabel(row: { KeyRequirement: string | null; KeyDeliverableId: number }): string {
  return row.KeyRequirement ?? keyDeliverablesMessages.deliverableFallback(row.KeyDeliverableId);
}

type Row = KeyDeliverableListRow;

function StatusCell({ row }: { row: Row }) {
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Badge value={row.Status} />
      {isOverdue(row.Deadline, row.Status, undefined, row.Progress) ? (
        <Badge value={keyDeliverablesMessages.overdue} />
      ) : null}
    </span>
  );
}

const P = keyDeliverablesMessages.placeholders;

const columns: DataViewColumn<Row>[] = [
  {
    key: "WbsCode",
    header: keyDeliverablesMessages.wbsCode,
    sort: "Wbs",
    priority: 1,
    render: (r) => <span className="tabular-nums">{r.WbsCode ?? ""}</span>,
  },
  textColumn({
    key: "KeyRequirement",
    header: keyDeliverablesMessages.deliverable,
    priority: 1,
    field: "keyRequirement",
    value: (r) => r.KeyRequirement,
    placeholder: P.deliverable,
    maxLength: 4000,
    render: (r) => rowLabel(r),
  }),
  // A parent's dates come from its sub-items (ADR-0027): shown, never edited here.
  dateColumn({
    key: "StartDate",
    header: keyDeliverablesMessages.startDate,
    priority: 2,
    field: "startDate",
    value: (r) => r.StartDate ?? null,
    placeholder: P.startDate,
    editable: (r) => !r.HasChildren,
  }),
  dateColumn({
    key: "Deadline",
    header: keyDeliverablesMessages.deadline,
    priority: 1,
    field: "deadline",
    value: (r) => r.Deadline,
    placeholder: P.deadline,
    editable: (r) => !r.HasChildren,
  }),
  listColumn({
    key: "Status",
    header: keyDeliverablesMessages.status,
    priority: 2,
    field: "status",
    list: "key-deliverable.status",
    value: (r) => r.Status,
    placeholder: P.status,
    render: (r) => <StatusCell row={r} />,
  }),
  listColumn({
    key: "Priority",
    header: keyDeliverablesMessages.priority,
    priority: 2,
    field: "priority",
    list: "key-deliverable.priority",
    value: (r) => r.Priority,
    placeholder: P.priority,
  }),
  {
    key: "AssignedTo",
    header: keyDeliverablesMessages.assignees,
    priority: 3,
    render: (r) => r.AssigneeNames ?? "",
  },
  // A parent's progress and effort come from its sub-items, so they are shown only.
  numberColumn({
    key: "PercentComplete",
    header: keyDeliverablesMessages.schedule.percentComplete,
    priority: 3,
    field: "percentComplete",
    value: (r) => r.PercentComplete ?? null,
    placeholder: keyDeliverablesMessages.schedule.notStated,
    min: 0,
    max: 100,
    render: (r) => (r.PercentComplete == null ? "" : `${Math.round(r.PercentComplete)}%`),
    editable: (r) => !r.HasChildren,
  }),
  numberColumn({
    key: "PlannedHours",
    header: keyDeliverablesMessages.schedule.plannedHours,
    priority: 3,
    field: "plannedHours",
    value: (r) => r.PlannedHours ?? null,
    placeholder: keyDeliverablesMessages.schedule.plannedHours,
    min: 0,
    editable: (r) => !r.HasChildren,
  }),
];

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
const saveCell = formCellSaver<Row, KeyDeliverableRow>(
  deliverableFormValues,
  updateKeyDeliverableAction,
);
const canEditRow = rowAllows("key-deliverables:update");

/**
 * Deliverables list (module #9): DataView grid + list with a URL-synced Sheet
 * (?d=new | ?d=<id>) for detail/edit — deep-linkable. List view is a datasheet
 * (ADR-0023): editable cells per the row's access and a new-entry row.
 */
export function DeliverablesView({
  projectId,
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  openDeliverable,
  sheetOpen,
  assigneeOptions,
  canAddStakeholder,
  canEdit,
  canCreate,
  canDelete,
  isExternal = false,
  canPackage = false,
  newAction,
}: {
  projectId: number;
  rows: KeyDeliverableListRow[];
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  /** Record resolved server-side from ?d=<id>; undefined for ?d=new. */
  openDeliverable?: KeyDeliverableRow;
  sheetOpen: boolean;
  assigneeOptions: StakeholderOption[];
  canAddStakeholder: boolean;
  canEdit: boolean;
  /** Shows the datasheet's new-entry row. */
  canCreate: boolean;
  canDelete: boolean;
  isExternal?: boolean;
  canPackage?: boolean;
  newAction?: React.ReactNode;
}) {
  const { update } = useListUrlState();
  const close = () => update({ d: null });
  const closeFormRef = useRef<(() => void) | null>(null);

  return (
    <>
      <DataView
        moduleKey="key-deliverables"
        rows={rows}
        totalCount={totalCount}
        page={page}
        initialView={initialView}
        initialLayout={layout}
        getRowId={(row) => row.KeyDeliverableId}
        getRowLabel={rowLabel}
        onOpen={(row) => update({ d: String(row.KeyDeliverableId) })}
        renderToolbar={(viewToggle) => (
          <DeliverablesToolbar projectId={projectId} canPackage={canPackage}>
            {viewToggle}
          </DeliverablesToolbar>
        )}
        renderCard={(row) => (
          <div className="flex flex-col gap-2">
            <p className="line-clamp-2 text-sm font-semibold text-ink">
              {row.WbsCode ? <span className="mr-1.5 tabular-nums">{row.WbsCode}</span> : null}
              {rowLabel(row)}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge value={row.Status} />
              <Badge value={row.Priority} />
              {isOverdue(row.Deadline, row.Status, undefined, row.Progress) ? (
                <Badge value={keyDeliverablesMessages.overdue} />
              ) : null}
            </div>
            {row.StartDate || row.Deadline ? (
              <p className="text-xs text-ink-muted">
                {[formatDate(row.StartDate), formatDate(row.Deadline)].filter(Boolean).join(" – ")}
              </p>
            ) : null}
            {row.AssigneeNames ? (
              <p className="text-xs text-ink-muted">{row.AssigneeNames}</p>
            ) : null}
          </div>
        )}
        columns={columns}
        sort={KEY_DELIVERABLE_SORT}
        datasheet={{
          canEditRow,
          saveCell,
          addRow: canCreate
            ? {
                undo: addUndo(
                  (row: { KeyDeliverableId: number; RowVer: number }) => row.KeyDeliverableId,
                  (row) =>
                    deleteKeyDeliverableAction({
                      keyDeliverableId: row.KeyDeliverableId,
                      rowVer: row.RowVer,
                    }),
                ),
                add: (values) =>
                  createKeyDeliverableAction({
                    ...values,
                    startDate: values.startDate || toDateInput(todayUtc()),
                    projectId: String(projectId),
                  }),
              }
            : undefined,
        }}
        empty={listEmptyState(filtersActive, keyDeliverablesMessages.emptyBody, newAction)}
      />
      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          if (!open) (closeFormRef.current ?? close)();
        }}
        title={
          openDeliverable
            ? keyDeliverablesMessages.editTitle
            : keyDeliverablesMessages.newDeliverable
        }
      >
        <DeliverableForm
          key={openDeliverable?.KeyDeliverableId ?? "new"}
          projectId={projectId}
          deliverable={openDeliverable}
          assigneeOptions={assigneeOptions}
          canAddStakeholder={canAddStakeholder}
          canEdit={canEdit}
          canDelete={canDelete}
          isExternal={isExternal}
          onDone={close}
          closeRequestRef={closeFormRef}
        />
        {openDeliverable ? (
          <div className="mt-6">
            <ClientRecordAttachments
              owner="key-deliverable"
              ownerId={openDeliverable.KeyDeliverableId}
              canEdit={canEdit}
            />
          </div>
        ) : null}
      </Sheet>
    </>
  );
}
