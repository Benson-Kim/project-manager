import { execProc } from "@/lib/db";
import {
  followOnActionRowSchema,
  projectBenefitRowSchema,
  qualityRecordRowSchema,
  reviewOfProductsRowSchema,
  type ApproveQualityRecordParsed,
  type CreateFollowOnActionParsed,
  type CreateProjectBenefitParsed,
  type CreateQualityRecordParsed,
  type DeleteFollowOnActionParsed,
  type DeleteProjectBenefitParsed,
  type DeleteQualityRecordParsed,
  type FollowOnAction,
  type ProjectBenefit,
  type QualityRecord,
  type ReviewOfProductsRow,
  type UpdateFollowOnActionParsed,
  type UpdateProjectBenefitParsed,
  type UpdateQualityRecordParsed,
} from "../schemas/quality-benefits";
import { readAllPages } from "./paging";

/**
 * Quality records, benefits and follow-on actions repository (ADR-0002) — stored procedures only,
 * every row zod-parsed at the boundary. Each function takes already-parsed input and never
 * re-parses it. The procs decide who may write: all three registers need the project's Manager.
 */

/** One page of a register, matching the procs' 100-row ceiling so paging stays exact. */
const PAGE_SIZE = 100;

const asDate = (value: Date | null) => value ?? null;

export async function listQualityRecords(
  projectId: number,
  actorUserId: number,
): Promise<QualityRecord[]> {
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, pageSize) =>
      execProc("usp_QualityRecord_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        SortBy: "PlannedDate",
        SortDir: "asc",
        Page: page,
        PageSize: pageSize,
      }),
    PAGE_SIZE,
  );
  return rows.map((row) => qualityRecordRowSchema.parse(row));
}

/**
 * The Review of Products roll-up the end stage and end project reports print. A stage narrows it
 * to that stage's products, which is what a stage gate answers for; the whole project is read
 * when no stage is given.
 */
export async function listReviewOfProducts(
  projectId: number,
  actorUserId: number,
  stageId: number | null = null,
): Promise<ReviewOfProductsRow[]> {
  const rows = await execProc("usp_QualityRecord_ReviewOfProducts", {
    ProjectId: projectId,
    StageId: stageId,
    ActorUserId: actorUserId,
  });
  return rows.map((row) => reviewOfProductsRowSchema.parse(row));
}

export async function createQualityRecord(
  input: CreateQualityRecordParsed,
  actorUserId: number,
): Promise<QualityRecord> {
  const rows = await execProc("usp_QualityRecord_Create", {
    ProjectId: input.projectId,
    KeyDeliverableId: input.keyDeliverableId,
    QualityMethod: input.qualityMethod,
    StageId: input.stageId ?? null,
    QualityCriteria: input.qualityCriteria,
    PlannedDate: asDate(input.plannedDate),
    CompletedDate: asDate(input.completedDate),
    ReviewerStakeholderId: input.reviewerStakeholderId ?? null,
    ApproverStakeholderId: null,
    Result: input.result,
    ApprovalDate: null,
    ApprovalNotes: null,
    OffSpecIssueId: input.offSpecIssueId ?? null,
    EvidenceAttachmentId: input.evidenceAttachmentId ?? null,
    ActorUserId: actorUserId,
  });
  return qualityRecordRowSchema.parse(rows[0]);
}

export async function updateQualityRecord(
  input: UpdateQualityRecordParsed,
  actorUserId: number,
): Promise<QualityRecord> {
  const rows = await execProc("usp_QualityRecord_Update", {
    QualityRecordId: input.qualityRecordId,
    RowVer: input.rowVer,
    KeyDeliverableId: input.keyDeliverableId,
    QualityMethod: input.qualityMethod,
    StageId: input.stageId ?? null,
    QualityCriteria: input.qualityCriteria,
    PlannedDate: asDate(input.plannedDate),
    CompletedDate: asDate(input.completedDate),
    ReviewerStakeholderId: input.reviewerStakeholderId ?? null,
    Result: input.result,
    OffSpecIssueId: input.offSpecIssueId ?? null,
    EvidenceAttachmentId: input.evidenceAttachmentId ?? null,
    ActorUserId: actorUserId,
  });
  return qualityRecordRowSchema.parse(rows[0]);
}

/** Records the approval against the check, the way a stage gate records the board's decision. */
export async function approveQualityRecord(
  input: ApproveQualityRecordParsed,
  actorUserId: number,
): Promise<QualityRecord> {
  const rows = await execProc("usp_QualityRecord_Approve", {
    QualityRecordId: input.qualityRecordId,
    RowVer: input.rowVer,
    ApproverStakeholderId: input.approverStakeholderId ?? null,
    ApprovalDate: asDate(input.approvalDate),
    ApprovalNotes: input.approvalNotes,
    Result: input.result,
    ActorUserId: actorUserId,
  });
  return qualityRecordRowSchema.parse(rows[0]);
}

export async function deleteQualityRecord(
  input: DeleteQualityRecordParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_QualityRecord_Delete", {
    QualityRecordId: input.qualityRecordId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}

export async function listProjectBenefits(
  projectId: number,
  actorUserId: number,
): Promise<ProjectBenefit[]> {
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, pageSize) =>
      execProc("usp_ProjectBenefit_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        SortBy: "Title",
        SortDir: "asc",
        Page: page,
        PageSize: pageSize,
      }),
    PAGE_SIZE,
  );
  return rows.map((row) => projectBenefitRowSchema.parse(row));
}

export async function createProjectBenefit(
  input: CreateProjectBenefitParsed,
  actorUserId: number,
): Promise<ProjectBenefit> {
  const rows = await execProc("usp_ProjectBenefit_Create", {
    ProjectId: input.projectId,
    Title: input.title,
    Category: input.category,
    ObjectiveId: input.objectiveId ?? null,
    OwnerStakeholderId: input.ownerStakeholderId ?? null,
    BaselineValue: input.baselineValue,
    TargetValue: input.targetValue,
    AchievedToDate: input.achievedToDate,
    ResidualExpected: input.residualExpected,
    NetBenefitNotes: input.netBenefitNotes,
    MeasurementMethod: input.measurementMethod,
    NextReviewDate: asDate(input.nextReviewDate),
    Status: input.status,
    ActorUserId: actorUserId,
  });
  return projectBenefitRowSchema.parse(rows[0]);
}

export async function updateProjectBenefit(
  input: UpdateProjectBenefitParsed,
  actorUserId: number,
): Promise<ProjectBenefit> {
  const rows = await execProc("usp_ProjectBenefit_Update", {
    BenefitId: input.benefitId,
    RowVer: input.rowVer,
    Title: input.title,
    Category: input.category,
    ObjectiveId: input.objectiveId ?? null,
    OwnerStakeholderId: input.ownerStakeholderId ?? null,
    BaselineValue: input.baselineValue,
    TargetValue: input.targetValue,
    AchievedToDate: input.achievedToDate,
    ResidualExpected: input.residualExpected,
    NetBenefitNotes: input.netBenefitNotes,
    MeasurementMethod: input.measurementMethod,
    NextReviewDate: asDate(input.nextReviewDate),
    Status: input.status,
    ActorUserId: actorUserId,
  });
  return projectBenefitRowSchema.parse(rows[0]);
}

export async function deleteProjectBenefit(
  input: DeleteProjectBenefitParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_ProjectBenefit_Delete", {
    BenefitId: input.benefitId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}

export async function listFollowOnActions(
  projectId: number,
  actorUserId: number,
): Promise<FollowOnAction[]> {
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, pageSize) =>
      execProc("usp_FollowOnAction_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        SortBy: "TargetDate",
        SortDir: "asc",
        Page: page,
        PageSize: pageSize,
      }),
    PAGE_SIZE,
  );
  return rows.map((row) => followOnActionRowSchema.parse(row));
}

export async function createFollowOnAction(
  input: CreateFollowOnActionParsed,
  actorUserId: number,
): Promise<FollowOnAction> {
  const rows = await execProc("usp_FollowOnAction_Create", {
    ProjectId: input.projectId,
    Title: input.title,
    StageId: input.stageId ?? null,
    RiskIssueId: input.riskIssueId ?? null,
    Description: input.description,
    AssignedOwner: input.assignedOwner,
    OwnerPersonId: input.ownerPersonId,
    TargetDate: asDate(input.targetDate),
    Status: input.status,
    HandoverNotes: input.handoverNotes,
    ActorUserId: actorUserId,
  });
  return followOnActionRowSchema.parse(rows[0]);
}

export async function updateFollowOnAction(
  input: UpdateFollowOnActionParsed,
  actorUserId: number,
): Promise<FollowOnAction> {
  const rows = await execProc("usp_FollowOnAction_Update", {
    FollowOnActionId: input.followOnActionId,
    RowVer: input.rowVer,
    Title: input.title,
    StageId: input.stageId ?? null,
    RiskIssueId: input.riskIssueId ?? null,
    Description: input.description,
    AssignedOwner: input.assignedOwner,
    OwnerPersonId: input.ownerPersonId,
    TargetDate: asDate(input.targetDate),
    Status: input.status,
    HandoverNotes: input.handoverNotes,
    ActorUserId: actorUserId,
  });
  return followOnActionRowSchema.parse(rows[0]);
}

export async function deleteFollowOnAction(
  input: DeleteFollowOnActionParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_FollowOnAction_Delete", {
    FollowOnActionId: input.followOnActionId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}
