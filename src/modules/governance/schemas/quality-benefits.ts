import { z } from "zod";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";

/**
 * Quality records, benefits and follow-on actions (app.QualityRecord, app.ProjectBenefit,
 * app.FollowOnAction, migration 119) — zod contracts for the governance module. Row schemas
 * mirror the SELECT shape of their procs exactly; input schemas are the single validation
 * source shared by the views and the actions.
 *
 * An approval is recorded by usp_QualityRecord_Approve alone, so the update input deliberately
 * carries no approver, approval date or approval notes.
 */

export const QUALITY_RESULTS = [
  "Planned",
  "In Review",
  "Passed",
  "Conditional",
  "Off-Spec",
] as const;

export type QualityResult = (typeof QUALITY_RESULTS)[number];

export const BENEFIT_CATEGORIES = [
  "Financial",
  "Operational",
  "Strategic",
  "Compliance",
  "Social",
  "Other",
] as const;

export type BenefitCategory = (typeof BENEFIT_CATEGORIES)[number];

export const BENEFIT_STATUSES = [
  "Planned",
  "In Progress",
  "Realized",
  "Partially Realized",
  "Not Realized",
] as const;

export type BenefitStatus = (typeof BENEFIT_STATUSES)[number];

export const FOLLOW_ON_ACTION_STATUSES = ["Open", "Assigned", "Completed"] as const;

export type FollowOnActionStatus = (typeof FOLLOW_ON_ACTION_STATUSES)[number];

export const QUALITY_METHOD_MAX = 150;
export const TITLE_MAX = 255;
export const VALUE_MAX = 255;

export const qualityResultSchema = z.enum(QUALITY_RESULTS);
export const benefitCategorySchema = z.enum(BENEFIT_CATEGORIES);
export const benefitStatusSchema = z.enum(BENEFIT_STATUSES);
export const followOnActionStatusSchema = z.enum(FOLLOW_ON_ACTION_STATUSES);

/** The sort keys usp_QualityRecord_List accepts, in its whitelist order. */
export const QUALITY_SORT = [
  "PlannedDate",
  "CompletedDate",
  "Result",
  "QualityMethod",
  "ProductName",
] as const;

/** The sort keys usp_ProjectBenefit_List accepts. */
export const BENEFIT_SORT = ["Title", "Category", "Status", "NextReviewDate"] as const;

/** The sort keys usp_FollowOnAction_List accepts. */
export const FOLLOW_ON_ACTION_SORT = ["Title", "Status", "TargetDate", "AssignedOwner"] as const;

const id = z.coerce.number().int().positive();
const rowVer = z.coerce.number().int().nonnegative();
const dateString = z.coerce.date().nullable();

/** A team member still being added as a stakeholder has no id yet. */
const stakeholderPick = z.coerce
  .number({ error: stakeholdersMessages.pickNotSaved })
  .int()
  .positive()
  .nullish()
  .transform((value) => value ?? null);

const optionalId = z.coerce
  .number()
  .int()
  .positive()
  .nullish()
  .transform((value) => value ?? null);

const optionalDate = z.coerce
  .date()
  .nullish()
  .transform((value) => value ?? null);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value == null || value === "" ? null : value));

const optionalLongText = z
  .string()
  .nullish()
  .transform((value) => (value == null || value.trim() === "" ? null : value));

/** One row of usp_QualityRecord_{List,Create,Update,Approve}. */
export const qualityRecordRowSchema = z
  .object({
    QualityRecordId: z.number().int(),
    ProjectId: z.number().int(),
    KeyDeliverableId: z.number().int(),
    ProductName: z.string().nullable(),
    StageId: z.number().int().nullable(),
    StageName: z.string().nullable(),
    QualityMethod: z.string(),
    QualityCriteria: z.string().nullable(),
    PlannedDate: dateString,
    CompletedDate: dateString,
    ReviewerStakeholderId: z.number().int().nullable(),
    ReviewerName: z.string().nullable(),
    ApproverStakeholderId: z.number().int().nullable(),
    ApproverName: z.string().nullable(),
    Result: qualityResultSchema,
    ApprovalDate: dateString,
    ApprovalNotes: z.string().nullable(),
    OffSpecIssueId: z.number().int().nullable(),
    EvidenceAttachmentId: z.number().int().nullable(),
    RowVer: rowVer,
  })
  .transform((row) => ({
    qualityRecordId: row.QualityRecordId,
    projectId: row.ProjectId,
    keyDeliverableId: row.KeyDeliverableId,
    productName: row.ProductName,
    stageId: row.StageId,
    stageName: row.StageName,
    qualityMethod: row.QualityMethod,
    qualityCriteria: row.QualityCriteria,
    plannedDate: row.PlannedDate,
    completedDate: row.CompletedDate,
    reviewerStakeholderId: row.ReviewerStakeholderId,
    reviewerName: row.ReviewerName === "" ? null : row.ReviewerName,
    approverStakeholderId: row.ApproverStakeholderId,
    approverName: row.ApproverName === "" ? null : row.ApproverName,
    result: row.Result,
    approvalDate: row.ApprovalDate,
    approvalNotes: row.ApprovalNotes,
    offSpecIssueId: row.OffSpecIssueId,
    evidenceAttachmentId: row.EvidenceAttachmentId,
    rowVer: row.RowVer,
  }));

export type QualityRecord = z.infer<typeof qualityRecordRowSchema>;

/** One row of usp_QualityRecord_ReviewOfProducts: the roll-up the end reports print. */
export const reviewOfProductsRowSchema = z
  .object({
    KeyDeliverableId: z.number().int(),
    ProductName: z.string().nullable(),
    QualityRecordsPlanned: z.coerce.number().int().nonnegative(),
    QualityRecordsCompleted: z.coerce.number().int().nonnegative(),
    ApprovalRecords: z.coerce.number().int().nonnegative(),
    OffSpecifications: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    keyDeliverableId: row.KeyDeliverableId,
    productName: row.ProductName,
    planned: row.QualityRecordsPlanned,
    completed: row.QualityRecordsCompleted,
    approvals: row.ApprovalRecords,
    offSpecifications: row.OffSpecifications,
  }));

export type ReviewOfProductsRow = z.infer<typeof reviewOfProductsRowSchema>;

const qualityFields = {
  keyDeliverableId: id,
  qualityMethod: z.string().trim().min(1).max(QUALITY_METHOD_MAX),
  stageId: optionalId,
  qualityCriteria: optionalLongText,
  plannedDate: optionalDate,
  completedDate: optionalDate,
  reviewerStakeholderId: stakeholderPick,
  result: qualityResultSchema,
  offSpecIssueId: optionalId,
  evidenceAttachmentId: optionalId,
};

/** A completed check cannot be dated before it was planned. */
const completedAfterPlanned = (
  value: { plannedDate: Date | null; completedDate: Date | null },
  ctx: z.RefinementCtx,
) => {
  if (value.plannedDate && value.completedDate && value.completedDate < value.plannedDate)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["completedDate"],
      message: "The completed date comes before the planned date",
    });
};

export const createQualityRecordInput = z
  .object({ projectId: id, ...qualityFields })
  .superRefine(completedAfterPlanned);

export type CreateQualityRecordInput = z.input<typeof createQualityRecordInput>;
export type CreateQualityRecordParsed = z.infer<typeof createQualityRecordInput>;

export const updateQualityRecordInput = z
  .object({ qualityRecordId: id, rowVer, ...qualityFields })
  .superRefine(completedAfterPlanned);

export type UpdateQualityRecordInput = z.input<typeof updateQualityRecordInput>;
export type UpdateQualityRecordParsed = z.infer<typeof updateQualityRecordInput>;

/**
 * The approval is its own input, as the stage gate and the board decision are: clearing the
 * approver clears the date and the notes with it, which is how a mistaken approval is undone.
 */
export const approveQualityRecordInput = z.object({
  qualityRecordId: id,
  rowVer,
  approverStakeholderId: stakeholderPick,
  approvalDate: optionalDate,
  approvalNotes: optionalLongText,
  result: qualityResultSchema.nullish().transform((value) => value ?? null),
});

export type ApproveQualityRecordInput = z.input<typeof approveQualityRecordInput>;
export type ApproveQualityRecordParsed = z.infer<typeof approveQualityRecordInput>;

export const deleteQualityRecordInput = z.object({ qualityRecordId: id, rowVer });

export type DeleteQualityRecordParsed = z.infer<typeof deleteQualityRecordInput>;

/** One row of usp_ProjectBenefit_{List,Create,Update}. */
export const projectBenefitRowSchema = z
  .object({
    BenefitId: z.number().int(),
    ProjectId: z.number().int(),
    ObjectiveId: z.number().int().nullable(),
    ObjectiveText: z.string().nullable(),
    Title: z.string(),
    Category: benefitCategorySchema,
    OwnerStakeholderId: z.number().int().nullable(),
    OwnerName: z.string().nullable(),
    BaselineValue: z.string().nullable(),
    TargetValue: z.string().nullable(),
    AchievedToDate: z.string().nullable(),
    ResidualExpected: z.string().nullable(),
    NetBenefitNotes: z.string().nullable(),
    MeasurementMethod: z.string().nullable(),
    NextReviewDate: dateString,
    Status: benefitStatusSchema,
    RowVer: rowVer,
  })
  .transform((row) => ({
    benefitId: row.BenefitId,
    projectId: row.ProjectId,
    objectiveId: row.ObjectiveId,
    objectiveText: row.ObjectiveText,
    title: row.Title,
    category: row.Category,
    ownerStakeholderId: row.OwnerStakeholderId,
    ownerName: row.OwnerName === "" ? null : row.OwnerName,
    baselineValue: row.BaselineValue,
    targetValue: row.TargetValue,
    achievedToDate: row.AchievedToDate,
    residualExpected: row.ResidualExpected,
    netBenefitNotes: row.NetBenefitNotes,
    measurementMethod: row.MeasurementMethod,
    nextReviewDate: row.NextReviewDate,
    status: row.Status,
    rowVer: row.RowVer,
  }));

export type ProjectBenefit = z.infer<typeof projectBenefitRowSchema>;

const benefitFields = {
  title: z.string().trim().min(1).max(TITLE_MAX),
  category: benefitCategorySchema,
  objectiveId: optionalId,
  ownerStakeholderId: stakeholderPick,
  baselineValue: optionalText(VALUE_MAX),
  targetValue: optionalText(VALUE_MAX),
  achievedToDate: optionalText(VALUE_MAX),
  residualExpected: optionalText(VALUE_MAX),
  netBenefitNotes: optionalLongText,
  measurementMethod: optionalLongText,
  nextReviewDate: optionalDate,
  status: benefitStatusSchema,
};

export const createProjectBenefitInput = z.object({ projectId: id, ...benefitFields });

export type CreateProjectBenefitInput = z.input<typeof createProjectBenefitInput>;
export type CreateProjectBenefitParsed = z.infer<typeof createProjectBenefitInput>;

export const updateProjectBenefitInput = z.object({ benefitId: id, rowVer, ...benefitFields });

export type UpdateProjectBenefitInput = z.input<typeof updateProjectBenefitInput>;
export type UpdateProjectBenefitParsed = z.infer<typeof updateProjectBenefitInput>;

export const deleteProjectBenefitInput = z.object({ benefitId: id, rowVer });

export type DeleteProjectBenefitParsed = z.infer<typeof deleteProjectBenefitInput>;

/** One row of usp_FollowOnAction_{List,Create,Update}. */
export const followOnActionRowSchema = z
  .object({
    FollowOnActionId: z.number().int(),
    ProjectId: z.number().int(),
    StageId: z.number().int().nullable(),
    StageName: z.string().nullable(),
    RiskIssueId: z.number().int().nullable(),
    IssueDescription: z.string().nullable(),
    Title: z.string(),
    Description: z.string().nullable(),
    AssignedOwner: z.string().nullable(),
    OwnerPersonId: z.number().int().nullish(),
    TargetDate: dateString,
    Status: followOnActionStatusSchema,
    HandoverNotes: z.string().nullable(),
    RowVer: rowVer,
  })
  .transform((row) => ({
    followOnActionId: row.FollowOnActionId,
    projectId: row.ProjectId,
    stageId: row.StageId,
    stageName: row.StageName,
    riskIssueId: row.RiskIssueId,
    issueDescription: row.IssueDescription,
    title: row.Title,
    description: row.Description,
    assignedOwner: row.AssignedOwner,
    ownerPersonId: row.OwnerPersonId ?? null,
    targetDate: row.TargetDate,
    status: row.Status,
    handoverNotes: row.HandoverNotes,
    rowVer: row.RowVer,
  }));

export type FollowOnAction = z.infer<typeof followOnActionRowSchema>;

const followOnActionFields = {
  title: z.string().trim().min(1).max(TITLE_MAX),
  stageId: optionalId,
  riskIssueId: optionalId,
  description: optionalLongText,
  assignedOwner: optionalText(VALUE_MAX),
  ownerPersonId: optionalId,
  targetDate: optionalDate,
  status: followOnActionStatusSchema,
  handoverNotes: optionalLongText,
};

export const createFollowOnActionInput = z.object({ projectId: id, ...followOnActionFields });

export type CreateFollowOnActionInput = z.input<typeof createFollowOnActionInput>;
export type CreateFollowOnActionParsed = z.infer<typeof createFollowOnActionInput>;

export const updateFollowOnActionInput = z.object({
  followOnActionId: id,
  rowVer,
  ...followOnActionFields,
});

export type UpdateFollowOnActionInput = z.input<typeof updateFollowOnActionInput>;
export type UpdateFollowOnActionParsed = z.infer<typeof updateFollowOnActionInput>;

export const deleteFollowOnActionInput = z.object({ followOnActionId: id, rowVer });

export type DeleteFollowOnActionParsed = z.infer<typeof deleteFollowOnActionInput>;
