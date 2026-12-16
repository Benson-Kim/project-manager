"use client";

import { useMemo } from "react";
import {
  CustomColumnsButton,
  type CustomColumnActionSet,
} from "@/components/custom-columns/custom-columns-dialog";
import { useCustomColumns } from "@/components/custom-columns/use-custom-columns";
import { Badge } from "@/components/ui/badge";
import { DataView } from "@/components/ui/data-view/data-view";
import {
  dateColumn,
  listColumn,
  projectColumn,
  richTextColumn,
  textColumn,
} from "@/components/ui/data-view/columns";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import type { WithRichViews } from "@/components/ui/rich-text/rich-views";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { ProjectLink } from "@/components/ui/project-link";
import { EmptyState } from "@/components/ui/states";
import { rowAllows } from "@/lib/auth/actor-access";
import type { ListSpace } from "@/lib/custom-columns/project-columns";
import type { ColumnLabel, RegisterColumn } from "@/lib/custom-columns/register";
import { formatDate } from "@/lib/format";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { personCellSaver } from "@/modules/people/schemas/person-ref";
import type { AddNew } from "@/components/ui/form/adding-combobox";
import { useAddingProjects } from "@/modules/projects/components/project-combobox";
import type { ProjectPicker } from "@/modules/projects/project-options";
import { createDailyActivityAction, updateDailyActivityAction } from "../actions";
import {
  clearActivityColumnLabelAction,
  createActivityChoiceAction,
  createActivityColumnAction,
  deleteActivityChoiceAction,
  deleteActivityColumnAction,
  moveActivityColumnAction,
  renameActivityChoiceAction,
  renameActivityColumnAction,
  setActivityCellAction,
  saveActivityOwnNamesAction,
  setActivityColumnKindAction,
  setActivityColumnLabelAction,
} from "../actions/columns";
import { DAILY_ACTIVITY_BUILT_IN_COLUMNS } from "../schemas/columns";
import type { DailyActivityListRow, DailyActivityRow } from "../schemas/daily-activity";
import { DAILY_ACTIVITY_REQUESTER, dailyActivityFormValues } from "../schemas/daily-activity-form";
import { dailyActivitySortNote } from "./sort-note";
import { DailyActivitiesToolbar } from "./daily-activities-toolbar";
import { DAILY_ACTIVITY_SORT } from "../schemas/daily-activity";

export type DailyActivityListItem = WithRichViews<DailyActivityListRow, "Comments">;
type Row = DailyActivityListItem;

const M = messages.dailyActivities;
const P = M.placeholders;

const columnActions: CustomColumnActionSet = {
  setLabel: setActivityColumnLabelAction,
  clearLabel: clearActivityColumnLabelAction,
  createColumn: createActivityColumnAction,
  renameColumn: renameActivityColumnAction,
  saveOwnNames: saveActivityOwnNamesAction,
  moveColumn: moveActivityColumnAction,
  setColumnKind: setActivityColumnKindAction,
  deleteColumn: deleteActivityColumnAction,
  createChoice: createActivityChoiceAction,
  renameChoice: renameActivityChoiceAction,
  deleteChoice: deleteActivityChoiceAction,
};

/** Who asked, on an activity's card, when anyone is named. */
export function RequesterLine({ row }: { row: DailyActivityRow }) {
  const requester = DAILY_ACTIVITY_REQUESTER.label(row);
  return requester ? <p className="text-xs text-ink-muted">{requester}</p> : null;
}

/**
 * The datasheet columns in the client's order (daily-activity column spec):
 * Project name, Requester, Request date, Contact method, Task or comments, My
 * activity or response received, My date, Status, Comments, Completed date, Time spent.
 * Task type, progress, assigned-to and what the time was logged against stay in the record sheet.
 * Users can still rearrange them (ADR-0023); this is the default.
 */
export function buildColumns(projects: ProjectPicker & { addNew?: AddNew }): DataViewColumn<Row>[] {
  return [
    projectColumn<Row>({ priority: 1, ...projects }),
    textColumn({
      key: "Requester",
      header: M.requester,
      priority: 2,
      field: DAILY_ACTIVITY_REQUESTER.field,
      value: DAILY_ACTIVITY_REQUESTER.label,
      placeholder: P.requester,
      maxLength: 255,
    }),
    dateColumn({
      key: "RequestDate",
      header: M.requestDate,
      priority: 2,
      field: "requestDate",
      value: (r) => r.RequestDate,
      placeholder: P.date,
    }),
    listColumn({
      key: "ContactMethod",
      header: M.contactMethod,
      priority: 2,
      field: "contactMethod",
      list: "daily-activity.contact-method",
      value: (r) => r.ContactMethod,
      placeholder: P.contactMethod,
      render: (r) => r.ContactMethod,
    }),
    textColumn({
      key: "Task",
      header: M.columns.task,
      priority: 1,
      field: "task",
      value: (r) => r.Task,
      placeholder: P.task,
    }),
    textColumn({
      key: "MyActivity",
      header: M.columns.myActivity,
      priority: 2,
      field: "myActivity",
      value: (r) => r.MyActivity,
      placeholder: P.myActivity,
    }),
    dateColumn({
      key: "ActivityDate",
      header: M.columns.activityDate,
      priority: 3,
      field: "activityDate",
      value: (r) => r.ActivityDate,
      placeholder: P.date,
    }),
    listColumn({
      key: "ActivityStatus",
      header: M.activityStatus,
      sort: "Status",
      priority: 1,
      field: "activityStatusId",
      list: "daily-activity.status",
      value: (r) => r.ActivityStatusId,
      currentLabel: (r) => r.ActivityStatus,
      placeholder: P.status,
    }),
    richTextColumn({
      key: "Comments",
      header: M.comments,
      priority: 3,
      field: "comments",
      value: (r) => r.Comments,
      placeholder: P.comments,
      view: (r) => r.views.Comments,
    }),
    dateColumn({
      key: "CompleteDate",
      header: M.columns.completeDate,
      priority: 3,
      field: "completeDate",
      value: (r) => r.CompleteDate,
      placeholder: P.date,
    }),
    {
      key: "TimeSpent",
      header: M.timeSpent,
      priority: 3,
      render: (r) => (
        <span className="block text-right tabular-nums">
          {r.TimeSpent === null ? "" : r.TimeSpent.toFixed(2)}
        </span>
      ),
      edit: {
        kind: "text",
        numeric: true,
        field: "timeSpent",
        value: (r) => (r.TimeSpent === null ? "" : String(r.TimeSpent)),
        placeholder: P.timeSpent,
        maxLength: 8,
      },
    },
  ];
}

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
export const saveDailyActivityCell = personCellSaver<Row, DailyActivityRow>(
  dailyActivityFormValues,
  updateDailyActivityAction,
  { rowId: (row) => row.DailyActivityId, cells: [DAILY_ACTIVITY_REQUESTER] },
);
const canEditRow = rowAllows("daily-activities:update");
const activityId = (row: Row) => row.DailyActivityId;
const NO_COLUMNS = { create: false, update: false, delete: false };

/**
 * Daily Activities list: DataView; opening a row syncs ?id= (sheet). List view
 * is a datasheet (ADR-0023): each row is editable per its own project access
 * (ActorAccess), including its project; the new-entry row adds to the project
 * its Project cell names (the route's or the filtered one by default).
 */
export function DailyActivitiesView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projects,
  projectFilterOptions,
  canCreate,
  newActivityAction,
  columnSpace,
  labels = [],
  addedColumns = [],
  canManageColumns = NO_COLUMNS,
}: {
  rows: Row[];
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  /** The Project column: where the actor may put an activity, and the new-entry row's project. */
  projects: ProjectPicker;
  /** The cross-project page's project filter; omitted on a project page (the route scopes it). */
  projectFilterOptions?: readonly { id: number; name: string }[];
  canCreate: boolean;
  newActivityAction?: React.ReactNode;
  /** Whose column names and added columns the list shows and the Columns tool changes. */
  columnSpace?: ListSpace;
  labels?: readonly ColumnLabel[];
  addedColumns?: readonly RegisterColumn[];
  canManageColumns?: { create: boolean; update: boolean; delete: boolean };
}) {
  const { searchParams, update } = useListUrlState();
  const pickable = useAddingProjects(projects);
  const columns = useMemo(() => buildColumns(pickable), [pickable]);
  // A project's own column names replace only the headings; keys, data, sorting and saved
  // layouts stay on the stable keys (ADR-0067).
  const { shownColumns, saveCell } = useCustomColumns<Row>({
    columns,
    labels,
    added: addedColumns,
    canEdit: canEditRow,
    rowId: activityId,
    setCell: setActivityCellAction,
    fallback: saveDailyActivityCell,
  });
  const sortNote = dailyActivitySortNote(shownColumns, {
    sort: searchParams.get("sort"),
    dir: searchParams.get("dir"),
  });

  return (
    <DataView
      moduleKey="daily-activities"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.DailyActivityId}
      getRowLabel={(row) => row.Task ?? String(row.DailyActivityId)}
      onOpen={(row) => update({ id: String(row.DailyActivityId) })}
      renderCard={(row) => (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-ink">
            {row.Task ?? row.MyActivity ?? messages.app.untitled}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Badge value={row.ActivityStatus} />
            {row.TaskType ? <Badge value={row.TaskType} /> : null}
          </div>
          {row.ProjectName ? (
            <p className="text-xs text-ink-muted">
              <ProjectLink projectId={row.ProjectId} className="text-accent">
                {row.ProjectName}
              </ProjectLink>
            </p>
          ) : null}
          <RequesterLine row={row} />
          {row.RequestDate ? (
            <p className="text-xs text-ink-muted">{formatDate(row.RequestDate)}</p>
          ) : null}
        </div>
      )}
      columns={shownColumns}
      sort={DAILY_ACTIVITY_SORT}
      datasheet={{
        canEditRow,
        saveCell,
        addRow: canCreate ? { add: (values) => createDailyActivityAction(values) } : undefined,
      }}
      renderToolbar={(viewToggle) => (
        <DailyActivitiesToolbar projectFilterOptions={projectFilterOptions} sortNote={sortNote}>
          {columnSpace ? (
            <CustomColumnsButton
              projectId={columnSpace.projectId}
              everyProject={columnSpace.everyProject}
              labels={labels}
              columns={addedColumns}
              can={canManageColumns}
              builtIns={DAILY_ACTIVITY_BUILT_IN_COLUMNS}
              actions={columnActions}
              title={messages.customColumns.activityTitle}
            />
          ) : null}
          {viewToggle}
        </DailyActivitiesToolbar>
      )}
      empty={
        filtersActive ? (
          <EmptyState title={messages.list.zeroResultsTitle} body={messages.list.zeroResultsBody} />
        ) : (
          <EmptyState
            title={messages.list.emptyTitle}
            body={messages.dailyActivities.emptyBody}
            action={newActivityAction}
          />
        )
      }
    />
  );
}
