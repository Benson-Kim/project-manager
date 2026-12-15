import { z } from "zod";
import { formText, type FormValues } from "@/components/ui/data-view/datasheet";
import { listChoice } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { richTextSchema, RICH_TEXT_FIELD_MAX } from "@/lib/rich-text/schema";
import {
  optionalPersonId,
  personCell,
  personFormValues,
} from "@/modules/people/schemas/person-ref";
import type { QuestionAnswerRow } from "./question-answer";

/**
 * QuestionAnswer form contract — ONE schema shared by the client Sheet form
 * (blur + submit validation over FormData strings) and the server actions.
 * FormData values are strings — "" → null for optional fields.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const questionAnswerFormSchema = z.object({
  projectId: z.coerce.number().int().positive(),
  question: z.string().trim().min(1, messages.questionsAnswers.questionRequired).max(4000),
  answer: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  /** Managed lists (ADR-0022): the proc checks the value against the live options. */
  category: listChoice,
  priority: listChoice,
  assignedTo: optionalText(255),
  assignedToPersonId: optionalPersonId,
});

export type QuestionAnswerFormValues = z.output<typeof questionAnswerFormSchema>;

export const updateQuestionAnswerFormSchema = questionAnswerFormSchema.extend({
  questionAnswerId: z.coerce.number().int().positive(),
  rowVer: z.coerce.number().int().nonnegative(),
});

export type UpdateQuestionAnswerFormValues = z.output<typeof updateQuestionAnswerFormSchema>;

/** Who answers, as a question shows it and the list's cell edits it: a person, or a typed name. */
export const QUESTION_ASSIGNED_TO = personCell<QuestionAnswerRow>({
  field: "assignedTo",
  personField: "assignedToPersonId",
  personId: (row) => row.AssignedToPersonId,
  personName: (row) => row.AssignedToPersonName,
  text: (row) => row.AssignedTo,
});

/** A Q&A record as the update form's values — what a datasheet cell edit sends (ADR-0023). */
export function questionAnswerFormValues(row: QuestionAnswerRow): FormValues {
  const assignedTo = personFormValues(row.AssignedToPersonId, formText(row.AssignedTo));
  return {
    questionAnswerId: String(row.QuestionAnswerId),
    rowVer: String(row.RowVer),
    projectId: formText(row.ProjectId),
    question: row.Question,
    answer: formText(row.Answer),
    category: formText(row.Category),
    priority: formText(row.Priority),
    assignedTo: assignedTo.text,
    assignedToPersonId: assignedTo.personId,
  };
}
