"use client";

import { MenuLink } from "@/components/ui/menu";
import { Badge } from "@/components/ui/badge";
import { DataView } from "@/components/ui/data-view/data-view";
import { listColumn, textColumn } from "@/components/ui/data-view/columns";
import { addUndo, formCellSaver } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { listEmptyState } from "@/components/ui/states";

import { rowAllows } from "@/lib/auth/actor-access";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";

import {
  createStakeholderAction,
  updateStakeholderAction,
  deleteStakeholderAction,
} from "../actions";
import type { StakeholderListRow, StakeholderRow } from "../schemas/stakeholder";
import { stakeholderFormValues } from "../schemas/stakeholder-form";

import { StakeholdersToolbar } from "./stakeholders-toolbar";
import { STAKEHOLDER_SORT } from "../schemas/stakeholder";

export function fullName(row: { FirstName: string; LastName: string | null }): string {
  return [row.FirstName, row.LastName].filter(Boolean).join(" ");
}

type Row = StakeholderListRow;
const P = stakeholdersMessages.placeholders;

const columns: DataViewColumn<Row>[] = [
  textColumn({
    key: "FirstName",
    header: stakeholdersMessages.firstName,
    priority: 1,
    field: "firstName",
    value: (r) => r.FirstName,
    placeholder: P.firstName,
    maxLength: 255,
  }),
  textColumn({
    key: "LastName",
    header: stakeholdersMessages.lastName,
    priority: 1,
    field: "lastName",
    value: (r) => r.LastName,
    placeholder: P.lastName,
    maxLength: 255,
  }),
  textColumn({
    key: "ProjectRole",
    header: stakeholdersMessages.projectRole,
    priority: 1,
    field: "projectRole",
    value: (r) => r.ProjectRole,
    placeholder: P.projectRole,
    maxLength: 255,
    render: (r) => <Badge value={r.ProjectRole} />,
  }),
  listColumn({
    key: "EngagementLevel",
    header: stakeholdersMessages.engagementLevel,
    priority: 2,
    field: "engagementLevel",
    list: "stakeholder.engagement-level",
    value: (r) => r.EngagementLevel,
    placeholder: P.engagementLevel,
  }),
  listColumn({
    key: "CommunicationPreference",
    header: stakeholdersMessages.communicationPreference,
    priority: 3,
    field: "communicationPreference",
    list: "stakeholder.communication-preference",
    value: (r) => r.CommunicationPreference,
    placeholder: P.communicationPreference,
    render: (r) => r.CommunicationPreference,
  }),
  listColumn({
    key: "CommunicationPurpose",
    header: stakeholdersMessages.communicationPurpose,
    priority: 3,
    field: "communicationPurpose",
    list: "stakeholder.communication-purpose",
    value: (r) => r.CommunicationPurpose,
    placeholder: P.communicationPurpose,
  }),
  listColumn({
    key: "CommunicationFrequency",
    header: stakeholdersMessages.communicationFrequency,
    priority: 3,
    field: "communicationFrequency",
    list: "stakeholder.communication-frequency",
    value: (r) => r.CommunicationFrequency,
    placeholder: P.communicationFrequency,
  }),
  textColumn({
    key: "DepartmentOrganization",
    header: stakeholdersMessages.departmentOrganization,
    priority: 2,
    field: "departmentOrganization",
    value: (r) => r.DepartmentOrganization,
    placeholder: P.departmentOrganization,
    maxLength: 255,
  }),
  textColumn({
    key: "EmailAddress",
    header: stakeholdersMessages.emailAddress,
    priority: 3,
    field: "emailAddress",
    value: (r) => r.EmailAddress,
    placeholder: P.emailAddress,
    maxLength: 255,
  }),
  textColumn({
    key: "PhoneNumber",
    header: stakeholdersMessages.phoneNumber,
    priority: 3,
    field: "phoneNumber",
    value: (r) => r.PhoneNumber,
    placeholder: P.phoneNumber,
    maxLength: 255,
  }),
];

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
const saveCell = formCellSaver<Row, StakeholderRow>(stakeholderFormValues, updateStakeholderAction);
const canEditRow = rowAllows("stakeholders:update");

/**
 * Stakeholders list (module #6): DataView; opening a row syncs ?id= (sheet).
 * List view is a datasheet (ADR-0023): editable cells and a new-entry row.
 */
export function StakeholdersView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectId,
  canCreate,
  newStakeholderAction,
}: {
  rows: StakeholderListRow[];
  projectId: number;
  /** Shows the datasheet's new-entry row. */
  canCreate: boolean;
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  newStakeholderAction?: React.ReactNode;
}) {
  const { update, searchParams } = useListUrlState();

  return (
    <DataView
      moduleKey="stakeholders"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.StakeholderId}
      getRowLabel={(row) => fullName(row)}
      onOpen={(row) =>
        update({ id: String(row.StakeholderId), page: searchParams.get("page") ?? null })
      }
      renderToolbar={(viewToggle) => <StakeholdersToolbar>{viewToggle}</StakeholdersToolbar>}
      moreItems={
        <MenuLink
          href={`/projects/${projectId}/stakeholders/export`}
          download
          testId="stakeholders-export-csv"
        >
          {stakeholdersMessages.exportCsv}
        </MenuLink>
      }
      renderCard={(row) => (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-ink">{fullName(row)}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge value={row.ProjectRole} />
            <Badge value={row.EngagementLevel} />
          </div>
          {row.DepartmentOrganization ? (
            <p className="text-xs text-ink-muted">{row.DepartmentOrganization}</p>
          ) : null}
          {row.EmailAddress ? <p className="text-xs text-ink-muted">{row.EmailAddress}</p> : null}
        </div>
      )}
      columns={columns}
      sort={STAKEHOLDER_SORT}
      datasheet={{
        canEditRow,
        saveCell,
        addRow: canCreate
          ? {
              undo: addUndo(
                (row: { StakeholderId: number; RowVer: number }) => row.StakeholderId,
                (row) =>
                  deleteStakeholderAction({ stakeholderId: row.StakeholderId, rowVer: row.RowVer }),
              ),
              add: (values) => createStakeholderAction({ ...values, projectId: String(projectId) }),
            }
          : undefined,
      }}
      empty={listEmptyState(filtersActive, stakeholdersMessages.emptyBody, newStakeholderAction)}
    />
  );
}
