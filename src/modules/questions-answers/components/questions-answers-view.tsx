"use client";

import { Badge } from "@/components/ui/badge";
import { listColumn, richTextColumn, textColumn } from "@/components/ui/data-view/columns";
import { DataView } from "@/components/ui/data-view/data-view";
import { richContent } from "@/components/ui/data-view/datasheet";
import type { DataViewColumn } from "@/components/ui/data-view/types";
import type { WithRichViews } from "@/components/ui/rich-text/rich-views";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { listEmptyState } from "@/components/ui/states";
import { rowAllows } from "@/lib/auth/actor-access";
import type { ListLayout } from "@/lib/list-layout";
import type { ViewMode } from "@/lib/list-params";
import { questionsAnswers } from "@/lib/messages/projects";
import { personColumn } from "@/modules/people/components/person-cell";
import { personCellSaver, pickedPeople } from "@/modules/people/schemas/person-ref";
import { createQuestionAnswerAction, updateQuestionAnswerAction } from "../actions";
import type { QuestionAnswerListRow, QuestionAnswerRow } from "../schemas/question-answer";
import { QUESTION_ASSIGNED_TO, questionAnswerFormValues } from "../schemas/question-answer-form";
import { QuestionsAnswersToolbar } from "./questions-answers-toolbar";
import { QUESTION_ANSWER_SORT } from "../schemas/question-answer";

export type QuestionAnswerListItem = WithRichViews<QuestionAnswerListRow, "Answer">;
type Row = QuestionAnswerListItem;
const P = questionsAnswers.placeholders;

export const questionAnswerColumns: DataViewColumn<Row>[] = [
  textColumn({
    key: "Question",
    header: questionsAnswers.question,
    priority: 1,
    field: "question",
    value: (r) => r.Question,
    placeholder: P.question,
    maxLength: 4000,
  }),
  richTextColumn({
    key: "Answer",
    header: questionsAnswers.answer,
    priority: 1,
    field: "answer",
    value: (r) => r.Answer,
    placeholder: P.answer,
    view: (r) => r.views.Answer,
  }),
  listColumn({
    key: "Category",
    header: questionsAnswers.category,
    priority: 1,
    field: "category",
    list: "question-answer.category",
    value: (r) => r.Category,
    placeholder: P.category,
  }),
  listColumn({
    key: "Priority",
    header: questionsAnswers.priority,
    priority: 2,
    field: "priority",
    list: "question-answer.priority",
    value: (r) => r.Priority,
    placeholder: P.priority,
  }),
  personColumn(QUESTION_ASSIGNED_TO, {
    key: "AssignedTo",
    header: questionsAnswers.assignedTo,
    priority: 2,
    placeholder: P.assignedTo,
    maxLength: 255,
  }),
];

/** Datasheet edits go through the same update action as the Sheet (ADR-0023). */
export const saveQuestionAnswerCell = personCellSaver<Row, QuestionAnswerRow>(
  questionAnswerFormValues,
  updateQuestionAnswerAction,
  { rowId: (row) => row.QuestionAnswerId, cells: [QUESTION_ASSIGNED_TO] },
);
const canEditRow = rowAllows("questions-answers:update");

/**
 * Q&A list (module #11): DataView grid + list; opening a row syncs ?id= (Sheet).
 * Card: question text truncated to 2 lines, answer to 3, category badge, priority badge.
 * List view is a datasheet (ADR-0023): editable cells and a new-entry row.
 */
export function QuestionsAnswersView({
  rows,
  totalCount,
  page,
  initialView,
  layout,
  filtersActive,
  projectId,
  canCreate,
  newQuestionAction,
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
  newQuestionAction?: React.ReactNode;
}) {
  const { update, searchParams } = useListUrlState();

  return (
    <DataView
      moduleKey="questions-answers"
      rows={rows}
      totalCount={totalCount}
      page={page}
      initialView={initialView}
      initialLayout={layout}
      getRowId={(row) => row.QuestionAnswerId}
      getRowLabel={(row) => row.Question}
      filtersActive={filtersActive}
      onOpen={(row) =>
        update({ id: String(row.QuestionAnswerId), page: searchParams.get("page") ?? null })
      }
      renderCard={(row) => (
        <div className="flex flex-col gap-1.5">
          {/* Question truncated to 2 lines per spec */}
          <p className="line-clamp-2 text-sm font-semibold text-ink">{row.Question}</p>
          {row.Answer ? (
            <div className="line-clamp-3 text-sm text-ink-muted">
              {richContent(row.views.Answer, row.Answer)}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <Badge value={row.Category} />
            <Badge value={row.Priority} />
          </div>
        </div>
      )}
      columns={questionAnswerColumns}
      sort={QUESTION_ANSWER_SORT}
      datasheet={{
        canEditRow,
        saveCell: saveQuestionAnswerCell,
        addRow: canCreate
          ? {
              add: (values) =>
                createQuestionAnswerAction({
                  ...pickedPeople(values, QUESTION_ASSIGNED_TO),
                  projectId: String(projectId),
                }),
            }
          : undefined,
      }}
      renderToolbar={(viewToggle) => (
        <QuestionsAnswersToolbar>{viewToggle}</QuestionsAnswersToolbar>
      )}
      empty={listEmptyState(filtersActive, questionsAnswers.emptyBody, newQuestionAction)}
    />
  );
}
