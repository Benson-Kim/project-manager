import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { formText, type FormValues } from "@/components/ui/data-view/datasheet";
import { datesInOrder, datesWere, storedDates } from "@/lib/date-range";
import { toDateInput } from "@/lib/format";
import { listChoice } from "@/lib/lookup-lists";
import { messages } from "@/lib/messages";
import { richTextSchema, RICH_TEXT_FIELD_MAX } from "@/lib/rich-text/schema";
import { visibilityScopeSchema, type VisibilityScope } from "@/lib/visibility";
import {
  optionalPersonId,
  personCell,
  personFormValues,
} from "@/modules/people/schemas/person-ref";
import type { RiskIssueRow } from "./risk-issue";

/**
 * RiskIssue form contract (#14) — ONE schema shared by the client Sheet form
 * (blur + submit validation over FormData strings) and the server actions.
 * FormData values are strings — "" → null for optional fields.
 *
 * Description and MitigationPlan take formatting (ADR-0025): the migrated
 * records carry HTML in both, and so do the two issue-control fields the board
 * reads, ImpactAnalysis and Recommendation (migration 118).
 * The five list fields are managed lists (ADR-0022): "" → null here, and the
 * procs check the value against the live list, so a forged payload still
 * cannot persist an unrecognised value.
 */

const dateInput = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || isCalendarDay(v), messages.risksIssues.invalidDate)
  .transform((v) => (v ? new Date(v) : null));

/** A hidden flag or checkbox: present and truthy means the box is ticked. */
const flag = z.preprocess(
  (v) => v === true || v === "on" || v === "true" || v === "1",
  z.boolean(),
);

/** The deliverable this issue is raised against; "" clears it. */
const deliverableId = z.preprocess(
  (v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v),
  z.coerce.number().int().positive().max(2_147_483_647).nullable(),
);

const riskIssueFields = z.object({
  projectId: z.coerce.number().int().positive(),
  description: richTextSchema({
    max: RICH_TEXT_FIELD_MAX,
    required: messages.risksIssues.descriptionRequired,
  }),
  category: listChoice,
  dateIdentified: dateInput,
  status: listChoice,
  priority: listChoice,
  impact: listChoice,
  probability: listChoice,
  mitigationPlan: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  owner: z
    .string()
    .trim()
    .max(255)
    .optional()
    .transform((v) => (v ? v : null)),
  ownerPersonId: optionalPersonId,
  dueDate: dateInput,
  visibilityScope: visibilityScopeSchema.optional(),
  issueType: listChoice,
  raisedByPersonId: optionalPersonId,
  reportAuthorPersonId: optionalPersonId,
  raisedBy: z
    .string()
    .trim()
    .max(255)
    .optional()
    .transform((v) => (v ? v : null)),
  reportAuthor: z
    .string()
    .trim()
    .max(255)
    .optional()
    .transform((v) => (v ? v : null)),
  severity: listChoice,
  impactAnalysis: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  recommendation: richTextSchema({ max: RICH_TEXT_FIELD_MAX }),
  affectedDeliverableId: deliverableId,
  closureDate: dateInput,
  formalReportRequired: flag,
});

/** A record is raised before it falls due, so the due date may not precede the date identified. */
const riskIssueDates = datesInOrder({
  start: "dateIdentified",
  end: "dueDate",
  message: messages.errors.dateOrder(
    messages.risksIssues.dueDate,
    messages.risksIssues.dateIdentified,
  ),
});

export const riskIssueFormSchema = riskIssueFields.superRefine(riskIssueDates);

export type RiskIssueFormValues = z.output<typeof riskIssueFormSchema>;

export const updateRiskIssueFormSchema = riskIssueFields
  .extend({
    riskIssueId: z.coerce.number().int().positive(),
    rowVer: z.coerce.number().int().nonnegative(),
    ...datesWere("dateIdentified", "dueDate"),
  })
  .superRefine(riskIssueDates);

export type UpdateRiskIssueFormValues = z.output<typeof updateRiskIssueFormSchema>;

/** The owner a record shows and the list's Owner cell edits: a linked person, or a typed name. */
export const RISK_ISSUE_OWNER = personCell<RiskIssueRow>({
  field: "owner",
  personField: "ownerPersonId",
  personId: (row) => row.OwnerPersonId,
  personName: (row) => row.OwnerPersonName,
  text: (row) => row.Owner,
});

/** A record as the update form's values — what a datasheet cell edit sends (ADR-0023). */
export function riskIssueFormValues(
  row: Omit<RiskIssueRow, "VisibilityScope"> & { VisibilityScope?: VisibilityScope },
): FormValues {
  const owner = personFormValues(row.OwnerPersonId, formText(row.Owner));
  return {
    riskIssueId: String(row.RiskIssueId),
    rowVer: String(row.RowVer),
    projectId: String(row.ProjectId),
    description: formText(row.Description),
    category: formText(row.Category),
    dateIdentified: toDateInput(row.DateIdentified),
    status: formText(row.Status),
    priority: formText(row.Priority),
    impact: formText(row.Impact),
    probability: formText(row.Probability),
    mitigationPlan: formText(row.MitigationPlan),
    owner: owner.text,
    ownerPersonId: owner.personId,
    dueDate: toDateInput(row.DueDate),
    visibilityScope: row.VisibilityScope ?? "Shared",
    issueType: formText(row.IssueType),
    raisedBy: formText(row.RaisedBy),
    raisedByPersonId: String(row.RaisedByPersonId ?? ""),
    reportAuthorPersonId: String(row.ReportAuthorPersonId ?? ""),
    reportAuthor: formText(row.ReportAuthor),
    severity: formText(row.Severity),
    impactAnalysis: formText(row.ImpactAnalysis),
    recommendation: formText(row.Recommendation),
    affectedDeliverableId: row.AffectedDeliverableId ? String(row.AffectedDeliverableId) : "",
    closureDate: toDateInput(row.ClosureDate),
    formalReportRequired: row.FormalReportRequired ? "on" : "",
    ...storedDates({ dateIdentified: row.DateIdentified, dueDate: row.DueDate }),
  };
}
