import { buildWbs } from "@/modules/key-deliverables/schemas/wbs";
import { getWbs } from "@/modules/key-deliverables/repository/key-deliverables";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { listProjectBenefits, listFollowOnActions, listReviewOfProducts } from "./quality-benefits";
import { listLessons } from "./lessons";
import { listProjectStages, listTolerances } from "./stages-tolerances";
import { listProjectAssignees } from "@/modules/projects/repository/project-assignees";
import { managementTeamRoles } from "../domain/project-board";
import { summariseTolerance } from "../domain/tolerance-calc";
import type {
  ReportSources,
  SourceDeliverable,
  SourceRegisterEntry,
} from "../domain/report-prefill";
import type { ReportType } from "../schemas/report";

/**
 * Gathering what a draft is built from. This is the only place that reads across modules for a
 * report: the pure builders in `domain/report-prefill.ts` take the result and never touch the
 * database, which is what lets every builder be tested without one.
 *
 * A work package is a top-level item of the work breakdown and a product is anything under it.
 * That is the reading the templates take — a package is handed to a team, the products are what
 * it delivers — and it needs no column the plan does not already have.
 */

/** Enough rows for a project's whole set of registers. */
const PAGE_SIZE = 100;

/** The project's own words, as the reports that quote the business case read them. */
export interface ProjectSourceRow {
  ProjectName: string;
  Mandate?: string | null;
  ProblemStatement?: string | null;
  ProjectScope?: string | null;
  ExpectedBenefits?: string | null;
  SuccessMetrics?: string | null;
  AlternativeSolutions?: string | null;
  KeyDependencies?: string | null;
  TailoringNotes?: string | null;
}

const asDate = (value: Date | string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
};

const asText = (value: string | null | undefined): string => value ?? "";

const asNumber = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function toRegisterEntry(row: {
  RiskIssueId: number;
  Description: string | null;
  Category: string | null;
  Status: string | null;
  Priority: string | null;
  Owner: string | null;
  IssueType: string | null;
  Severity: string | null;
  DateIdentified: Date | null;
  RaisedBy: string | null;
  ReportAuthor: string | null;
  ImpactAnalysis: string | null;
  Recommendation: string | null;
  DecisionSummary: string | null;
  DecisionDate: Date | null;
  ApprovedBy: string | null;
  ClosureDate: Date | null;
}): SourceRegisterEntry {
  return {
    reference: String(row.RiskIssueId),
    description: asText(row.Description),
    category: asText(row.Category),
    status: asText(row.Status),
    owner: asText(row.Owner),
    issueType: row.IssueType,
    priority: row.Priority,
    severity: row.Severity,
    dateIdentified: asDate(row.DateIdentified),
    raisedBy: row.RaisedBy,
    reportAuthor: row.ReportAuthor,
    impactAnalysis: row.ImpactAnalysis,
    recommendation: row.Recommendation,
    decisionSummary: row.DecisionSummary,
    decisionDate: asDate(row.DecisionDate),
    approvedBy: row.ApprovedBy,
    closureDate: asDate(row.ClosureDate),
  };
}

/** What the caller knows about the document before its content exists. */
export interface ReportScope {
  reportType: ReportType;
  stageId: number | null;
  riskIssueId: number | null;
  periodStart: string | null;
  periodEnd: string | null;
}

/** Read everything a draft of this report type needs. */
export async function gatherReportSources(
  projectId: number,
  actorUserId: number,
  project: ProjectSourceRow,
  scope: ReportScope,
): Promise<ReportSources> {
  const [wbs, issues, stages, tolerances, reviews, benefits, followOnActions, lessons, assignees] =
    await Promise.all([
      getWbs(projectId, actorUserId),
      listRiskIssues({ q: undefined, dir: "asc", page: 1 }, actorUserId, projectId, {}, PAGE_SIZE),
      listProjectStages(projectId, actorUserId),
      listTolerances(projectId, actorUserId),
      listReviewOfProducts(projectId, actorUserId),
      listProjectBenefits(projectId, actorUserId),
      listFollowOnActions(projectId, actorUserId),
      listLessons(projectId, actorUserId),
      listProjectAssignees(projectId, actorUserId),
    ]);

  const tree = buildWbs(wbs.items);
  const deliverables: SourceDeliverable[] = tree.order.map((id) => {
    const node = tree.nodes.get(id)!;
    return {
      reference: node.code,
      name: node.item.name,
      status: asText(node.item.status),
      notes: asText(node.item.note),
      stageId: null,
      isWorkPackage: node.depth === 1,
      actualDate: asDate(node.item.actualDate),
      deadline: asDate(node.item.end),
    };
  });

  const registerEntries = issues.map(toRegisterEntry);
  const stage = stages.find((row) => row.stageId === scope.stageId) ?? null;
  const stageTolerance =
    stage === null ? null : (tolerances.find((row) => row.stageId === stage.stageId) ?? null);

  return {
    project: {
      name: project.ProjectName,
      mandate: project.Mandate ?? null,
      problemStatement: project.ProblemStatement ?? null,
      projectScope: project.ProjectScope ?? null,
      expectedBenefits: project.ExpectedBenefits ?? null,
      successMetrics: project.SuccessMetrics ?? null,
      alternativeSolutions: project.AlternativeSolutions ?? null,
      keyDependencies: project.KeyDependencies ?? null,
      tailoringNotes: project.TailoringNotes ?? null,
    },
    stage:
      stage === null
        ? null
        : {
            name: stage.name,
            status: stage.status,
            plannedStart: asDate(stage.plannedStart),
            plannedEnd: asDate(stage.plannedEnd),
            actualStart: asDate(stage.actualStart),
            actualEnd: asDate(stage.actualEnd),
            toleranceSummary: summariseTolerance({
              plannedEnd: stage.plannedEnd,
              forecastEnd: stage.actualEnd,
              baselineBudget: stage.baselineBudget ?? null,
              forecastCost: stage.forecastSpend,
              timePlusDays: stageTolerance?.timePlusDays ?? null,
              timeMinusDays: stageTolerance?.timeMinusDays ?? null,
              costPlusPct: stageTolerance?.costPlusPct ?? null,
              costMinusPct: stageTolerance?.costMinusPct ?? null,
              costPlusAmount: stageTolerance?.costPlusAmount ?? null,
              costMinusAmount: stageTolerance?.costMinusAmount ?? null,
              manualStatus: stageTolerance?.manualStatus ?? null,
            }),
          },
    deliverables,
    registerEntries,
    productReviews: reviews.map((row) => ({
      name: asText(row.productName),
      qualityRecordsPlanned: row.planned,
      qualityRecordsCompleted: row.completed,
      approvalRecords: row.approvals,
      offSpecifications: row.offSpecifications,
    })),
    benefits: benefits.map((benefit) => ({
      title: benefit.title,
      category: benefit.category,
      status: benefit.status,
      baselineValue: asNumber(benefit.baselineValue),
      targetValue: asNumber(benefit.targetValue),
      achievedToDate: asNumber(benefit.achievedToDate),
      residualExpected: asNumber(benefit.residualExpected),
      netBenefitNotes: benefit.netBenefitNotes,
    })),
    followOnActions: followOnActions.map((action) => ({
      title: action.title,
      description: action.description,
      owner: action.assignedOwner,
      targetDate: asDate(action.targetDate),
      status: action.status,
    })),
    lessons: lessons.map((lesson) => ({
      event: lesson.eventText,
      effect: lesson.effectText,
      causes: lesson.causesTrigger,
      earlyWarnings: lesson.earlyWarnings,
      identifiedAsRisk: lesson.identifiedAsRisk,
      recommendations: lesson.recommendations,
    })),
    roles: managementTeamRoles(assignees),
    subjectEntry:
      scope.riskIssueId === null
        ? null
        : (registerEntries.find((entry) => entry.reference === String(scope.riskIssueId)) ?? null),
    periodStart: scope.periodStart,
    periodEnd: scope.periodEnd,
  };
}
