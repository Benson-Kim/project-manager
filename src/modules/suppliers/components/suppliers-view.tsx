"use client";

import { customColumns } from "@/lib/messages/common";
import { suppliers } from "@/lib/messages/projects";
import {
  customColumnSettings,
  type CustomColumnActionSet,
} from "@/components/custom-columns/custom-columns-dialog";
import { useCustomColumns } from "@/components/custom-columns/use-custom-columns";
import { Badge } from "@/components/ui/badge";
import { dateColumn, listColumn, textColumn } from "@/components/ui/data-view/columns";
import { DataView } from "@/components/ui/data-view/data-view";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { listEmptyState } from "@/components/ui/states";

import { rowAllows } from "@/lib/auth/actor-access";
import type { ColumnLabel, RegisterColumn } from "@/lib/custom-columns/register";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { formatDate } from "@/lib/format";

import { createSupplierAction, updateSupplierAction } from "../actions";
import {
  clearSupplierColumnLabelAction,
  createSupplierChoiceAction,
  createSupplierColumnAction,
  deleteSupplierChoiceAction,
  deleteSupplierColumnAction,
  moveSupplierColumnAction,
  renameSupplierChoiceAction,
  renameSupplierColumnAction,
  setSupplierCellAction,
  setSupplierColumnKindAction,
  setSupplierColumnLabelAction,
} from "../actions/columns";
import { SUPPLIER_BUILT_IN_COLUMNS } from "../schemas/columns";
import type { SupplierListRow, SupplierRow } from "../schemas/supplier";
import { personColumn } from "@/modules/people/components/person-cell";
import { personCellSaver, pickedPeople } from "@/modules/people/schemas/person-ref";
import { SUPPLIER_CONTACT, supplierFormValues } from "../schemas/supplier-form";

import { SuppliersToolbar } from "./suppliers-toolbar";
import { SUPPLIER_SORT } from "../schemas/supplier";

export function contractRange(row: {
  ContractStartDate: Date | null;
  ContractEndDate: Date | null;
}): string {
  const start = formatDate(row.ContractStartDate);
  const end = formatDate(row.ContractEndDate);
  if (!start && !end) return "";
  return `${start || "—"} → ${end || "—"}`;
}

type Row = SupplierListRow;
const P = suppliers.placeholders;

const columns: DataViewColumn<Row>[] = [
  textColumn({
    key: "SupplierName",
    header: suppliers.supplierName,
    priority: 1,
    field: "supplierName",
    value: (r) => r.SupplierName,
    placeholder: P.supplierName,
    maxLength: 255,
  }),
  dateColumn({
    key: "ContractEndDate",
    header: suppliers.contractEndDate,
    priority: 1,
    field: "contractEndDate",
    value: (r) => r.ContractEndDate,
    placeholder: P.contractEndDate,
  }),
  personColumn(SUPPLIER_CONTACT, {
    key: "ContactPerson",
    header: suppliers.contactPerson,
    priority: 2,
    placeholder: P.contactPerson,
    maxLength: 255,
  }),
  listColumn({
    key: "Rating",
    header: suppliers.rating,
    priority: 2,
    field: "rating",
    list: "supplier.rating",
    value: (r) => r.Rating,
    placeholder: P.rating,
  }),
  textColumn({
    key: "City",
    header: suppliers.city,
    priority: 3,
    field: "city",
    value: (r) => r.City,
    placeholder: P.city,
    maxLength: 255,
  }),
  textColumn({
    key: "EmailAddress",
    header: suppliers.emailAddress,
    priority: 3,
    field: "emailAddress",
    value: (r) => r.EmailAddress,
    placeholder: P.emailAddress,
    maxLength: 255,
  }),
];

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
const saveFormCell = personCellSaver<Row, SupplierRow>(supplierFormValues, updateSupplierAction, {
  rowId: (row) => row.SupplierId,
  cells: [SUPPLIER_CONTACT],
});
const canEditRow = rowAllows("suppliers:update");
const supplierId = (row: Row) => row.SupplierId;
const NO_COLUMNS = { create: false, update: false, delete: false };

const columnActions: CustomColumnActionSet = {
  setLabel: setSupplierColumnLabelAction,
  clearLabel: clearSupplierColumnLabelAction,
  createColumn: createSupplierColumnAction,
  renameColumn: renameSupplierColumnAction,
  moveColumn: moveSupplierColumnAction,
  setColumnKind: setSupplierColumnKindAction,
  deleteColumn: deleteSupplierColumnAction,
  createChoice: createSupplierChoiceAction,
  renameChoice: renameSupplierChoiceAction,
  deleteChoice: deleteSupplierChoiceAction,
};

/**
 * Suppliers list (module #7): DataView; opening a row syncs ?id=. List view is
 * a datasheet (ADR-0023): editable cells and a new-entry row.
 */
export function SuppliersView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectId,
  labels = [],
  addedColumns = [],
  canManageColumns = NO_COLUMNS,
  canCreate,
  newSupplierAction,
}: {
  rows: SupplierListRow[];
  projectId: number;
  /** Shows the datasheet's new-entry row. */
  canCreate: boolean;
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  /** The project's renamed headings and added columns. */
  labels?: readonly ColumnLabel[];
  addedColumns?: readonly RegisterColumn[];
  canManageColumns?: { create: boolean; update: boolean; delete: boolean };
  newSupplierAction?: React.ReactNode;
}) {
  const { update } = useListUrlState();
  const { shownColumns, saveCell } = useCustomColumns<Row>({
    columns,
    labels,
    added: addedColumns,
    canEdit: canEditRow,
    rowId: supplierId,
    setCell: setSupplierCellAction,
    fallback: saveFormCell,
  });

  return (
    <DataView
      moduleKey="suppliers"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.SupplierId}
      getRowLabel={(row) => row.SupplierName}
      onOpen={(row) => update({ id: String(row.SupplierId) })}
      renderCard={(row) => (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-ink">{row.SupplierName}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge value={row.Rating} />
          </div>
          {row.ContactPerson ? <p className="text-xs text-ink-muted">{row.ContactPerson}</p> : null}
          {contractRange(row) ? (
            <p className="text-xs text-ink-muted">{contractRange(row)}</p>
          ) : null}
        </div>
      )}
      columns={shownColumns}
      sort={SUPPLIER_SORT}
      datasheet={{
        canEditRow,
        saveCell,
        addRow: canCreate
          ? {
              add: (values) =>
                createSupplierAction({
                  ...pickedPeople(values, SUPPLIER_CONTACT),
                  projectId: String(projectId),
                }),
            }
          : undefined,
      }}
      columnSettings={customColumnSettings({
        projectId: projectId,
        labels: labels,
        columns: addedColumns,
        can: canManageColumns,
        builtIns: SUPPLIER_BUILT_IN_COLUMNS,
        actions: columnActions,
        title: customColumns.supplierTitle,
      })}
      renderToolbar={(viewToggle) => <SuppliersToolbar>{viewToggle}</SuppliersToolbar>}
      empty={listEmptyState(filtersActive, suppliers.emptyBody, newSupplierAction)}
    />
  );
}
