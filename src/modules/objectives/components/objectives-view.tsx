"use client";

import { richTextColumn, textColumn } from "@/components/ui/data-view/columns";
import { DataView } from "@/components/ui/data-view/data-view";
import { formCellSaver, richContent } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import type { WithRichViews } from "@/components/ui/rich-text/rich-views";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { listEmptyState } from "@/components/ui/states";
import { rowAllows } from "@/lib/auth/actor-access";
import { formatDate } from "@/lib/format";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { app } from "@/lib/messages/common";
import { objectives } from "@/lib/messages/projects";
import { createObjectiveAction, updateObjectiveAction } from "../actions";
import type { ObjectiveListRow, ObjectiveRow } from "../schemas/objective";
import { objectiveFormValues } from "../schemas/objective-form";
import { ObjectivesToolbar } from "./objectives-toolbar";

export type ObjectiveListItem = WithRichViews<ObjectiveListRow, "QSuccess">;
type Row = ObjectiveListItem;
const P = objectives.placeholders;

const columns: DataViewColumn<Row>[] = [
  textColumn({
    key: "ObjectiveText",
    header: objectives.objectiveText,
    priority: 1,
    field: "objectiveText",
    value: (r) => r.ObjectiveText,
    placeholder: P.objectiveText,
    maxLength: 2000,
  }),
  textColumn({
    key: "QMeasurable",
    header: objectives.qMeasurable,
    priority: 2,
    field: "qMeasurable",
    value: (r) => r.QMeasurable,
    placeholder: P.qMeasurable,
    maxLength: 255,
  }),
  richTextColumn({
    key: "QSuccess",
    header: objectives.qSuccess,
    priority: 2,
    field: "qSuccess",
    value: (r) => r.QSuccess,
    placeholder: P.qSuccess,
    view: (r) => r.views.QSuccess,
  }),
  textColumn({
    key: "QAlignmentStrategy",
    header: objectives.qAlignmentStrategy,
    priority: 2,
    field: "qAlignmentStrategy",
    value: (r) => r.QAlignmentStrategy,
    placeholder: P.qAlignmentStrategy,
    maxLength: 255,
  }),
  {
    key: "CreatedAtUtc",
    header: objectives.addedAt,
    priority: 3,
    render: (r) => formatDate(r.CreatedAtUtc),
  },
];

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
const saveCell = formCellSaver<Row, ObjectiveRow>(objectiveFormValues, updateObjectiveAction);
const canEditRow = rowAllows("objectives:update");

/** Objectives list (module #9): DataView; opening a row syncs ?id= sheet. */
export function ObjectivesView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectId,
  canCreate,
  newObjectiveAction,
}: {
  rows: Row[];
  projectId: number;
  /** Shows the datasheet's new-entry row. */
  canCreate: boolean;
  totalCount: number;
  page: number;
  initialView: ViewMode;
  /** The user's saved datasheet layout (DataView initialLayout). */
  layout?: ListLayout | null;
  filtersActive: boolean;
  newObjectiveAction?: React.ReactNode;
}) {
  const { update } = useListUrlState();

  return (
    <DataView
      moduleKey="objectives"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.ObjectiveId}
      getRowLabel={(row) => row.ObjectiveText ?? app.untitled}
      onOpen={(row) => update({ id: String(row.ObjectiveId) })}
      renderCard={(row) => (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-ink">{row.ObjectiveText ?? app.untitled}</p>
          {row.QMeasurable ? (
            <p className="text-xs text-ink-muted">
              {objectives.qMeasurable}: {row.QMeasurable}
            </p>
          ) : null}
          {row.QSuccess ? (
            <div className="text-xs text-ink-muted">
              {objectives.qSuccess}: {richContent(row.views.QSuccess, row.QSuccess)}
            </div>
          ) : null}
        </div>
      )}
      columns={columns}
      datasheet={{
        canEditRow,
        saveCell,
        addRow: canCreate
          ? { add: (values) => createObjectiveAction({ ...values, projectId: String(projectId) }) }
          : undefined,
      }}
      renderToolbar={(viewToggle) => <ObjectivesToolbar>{viewToggle}</ObjectivesToolbar>}
      empty={listEmptyState(filtersActive, objectives.emptyBody, newObjectiveAction)}
    />
  );
}
