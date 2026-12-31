import { execProc } from "@/lib/db";
import { personRef } from "@/modules/people/schemas/person-ref";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import {
  createRiskIssueInput,
  linkRiskIssueDecisionInput,
  riskIssueListRowSchema,
  riskIssueRowSchema,
  updateRiskIssueInput,
  type CreateRiskIssueInput,
  type CreateRiskIssueParsed,
  type LinkRiskIssueDecisionInput,
  type RiskIssueListRow,
  type RiskIssueRow,
  type UpdateRiskIssueInput,
} from "../schemas/risk-issue";

/**
 * RiskIssue repository — stored procedures only, zod row parsing
 * (STANDARDS §2.5), list params forwarded 1:1.
 * Procs resolve the actor's project access from @ActorUserId (ADR-0021).
 */

export interface RiskIssueListFilters {
  category?: string | null;
  status?: string | null;
  issueType?: string | null;
  severity?: string | null;
}

function toProcParams(input: CreateRiskIssueParsed) {
  const owner = personRef(input.ownerPersonId, input.owner);
  return {
    Description: input.description,
    Category: input.category ?? null,
    DateIdentified: input.dateIdentified ?? null,
    Status: input.status ?? null,
    Priority: input.priority ?? null,
    Impact: input.impact ?? null,
    Probability: input.probability ?? null,
    MitigationPlan: input.mitigationPlan ?? null,
    Owner: owner.text,
    DueDate: input.dueDate ?? null,
    OwnerPersonId: owner.personId,
    IssueType: input.issueType ?? null,
    RaisedBy: input.raisedBy ?? null,
    RaisedByPersonId: input.raisedByPersonId ?? null,
    ReportAuthor: input.reportAuthor ?? null,
    ReportAuthorPersonId: input.reportAuthorPersonId ?? null,
    Severity: input.severity ?? null,
    ImpactAnalysis: input.impactAnalysis ?? null,
    Recommendation: input.recommendation ?? null,
    AffectedDeliverableId: input.affectedDeliverableId ?? null,
    ClosureDate: input.closureDate ?? null,
    FormalReportRequired: input.formalReportRequired,
  };
}

export async function createRiskIssue(
  input: CreateRiskIssueInput,
  actorUserId: number,
): Promise<RiskIssueRow> {
  const parsed = createRiskIssueInput.parse(input);
  const rows = await execProc<RiskIssueRow>("usp_RiskIssue_Create", {
    ProjectId: parsed.projectId,
    ...toProcParams(parsed),
    VisibilityScope: parsed.visibilityScope ?? "Shared",
    ActorUserId: actorUserId,
  });
  if (rows.length === 0) {
    const { AppError: AE } = await import("@/lib/errors");
    throw new AE("INTERNAL", "Create returned no rows");
  }
  return riskIssueRowSchema.parse(rows[0]);
}

export async function getRiskIssueById(
  riskIssueId: number,
  actorUserId: number,
): Promise<RiskIssueRow> {
  const rows = await execProc<RiskIssueRow>("usp_RiskIssue_GetById", {
    RiskIssueId: riskIssueId,
    ActorUserId: actorUserId,
  });
  if (rows.length === 0) {
    const { AppError: AE } = await import("@/lib/errors");
    throw new AE("NOT_FOUND", "RiskIssue not found");
  }
  return riskIssueRowSchema.parse(rows[0]);
}

export async function listRiskIssues(
  params: ListParams,
  actorUserId: number,
  projectId: number | null = null,
  filters: RiskIssueListFilters = {},
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<RiskIssueListRow[]> {
  const rows = await execProc<RiskIssueListRow>("usp_RiskIssue_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    ...toProcListParams(params, pageSize),
    Category: filters.category ?? null,
    Status: filters.status ?? null,
    IssueType: filters.issueType ?? null,
    Severity: filters.severity ?? null,
  });
  return rows.map((r) => riskIssueListRowSchema.parse(r));
}

export async function updateRiskIssue(
  input: UpdateRiskIssueInput,
  actorUserId: number,
): Promise<RiskIssueRow> {
  const parsed = updateRiskIssueInput.parse(input);
  const rows = await execProc<RiskIssueRow>("usp_RiskIssue_Update", {
    RiskIssueId: parsed.riskIssueId,
    ProjectId: parsed.projectId,
    ...toProcParams(parsed),
    VisibilityScope: parsed.visibilityScope ?? null,
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  if (rows.length === 0) {
    const { AppError: AE } = await import("@/lib/errors");
    throw new AE("INTERNAL", "Update returned no rows");
  }
  return riskIssueRowSchema.parse(rows[0]);
}

/** Record (or clear) the board's decision on one issue — usp_RiskIssue_LinkDecision. */
export async function linkRiskIssueDecision(
  input: LinkRiskIssueDecisionInput,
  actorUserId: number,
): Promise<RiskIssueRow> {
  const parsed = linkRiskIssueDecisionInput.parse(input);
  const rows = await execProc<RiskIssueRow>("usp_RiskIssue_LinkDecision", {
    RiskIssueId: parsed.riskIssueId,
    DecisionId: parsed.decisionId ?? null,
    DecisionSummary: parsed.decisionSummary ?? null,
    DecisionDate: parsed.decisionDate ?? null,
    ApprovedBy: parsed.approvedBy ?? null,
    ApprovedByPersonId: parsed.approvedByPersonId ?? null,
    RowVer: parsed.rowVer,
    ActorUserId: actorUserId,
  });
  if (rows.length === 0) {
    const { AppError: AE } = await import("@/lib/errors");
    throw new AE("INTERNAL", "Link decision returned no rows");
  }
  return riskIssueRowSchema.parse(rows[0]);
}

export async function deleteRiskIssue(
  riskIssueId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_RiskIssue_Delete", {
    RiskIssueId: riskIssueId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}
