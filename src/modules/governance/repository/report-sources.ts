import { buildWbs, itemProgress, planProgress } from "@/modules/key-deliverables/schemas/wbs";
import { calendarFor } from "@/modules/key-deliverables/schemas/work-calendar";
import { getWbs } from "@/modules/key-deliverables/repository/key-deliverables";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { listProjectBenefits, listFollowOnActions, listReviewOfProducts } from "./quality-benefits";
import { listLessons } from "./lessons";
import { listAllProductDescriptions } from "./product-descriptions";
import { listProjectStages, listTolerances } from "./stages-tolerances";
import { listProjectAssignees } from "@/modules/projects/repository/project-assignees";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import type { VisibilityScope } from "@/lib/visibility";
import { readAllPages } from "./paging";
import { managementTeamRoles } from "../domain/project-board";
import { summariseTolerance } from "../domain/tolerance-calc";
import {
  withinWorkPackages,
  type ReportSources,
  type SourceDeliverable,
  type SourceRegisterEntry,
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

/** One page of a register, matching the proc's 100-row ceiling. */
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

/**
 * A benefit is measured in whatever unit the project uses — "95%", "10 hours", "KES 1,000" — so
 * the register keeps the words the author typed and the reports print them unchanged.
 */
const asMeasurement = (value: string | null | undefined): string | null => {
  const text = (value ?? "").trim();
  return text === "" ? null : text;
};

/** Register prose is rich text; a report body is plain, so the markup comes off here. */
const asPlain = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const text = richTextToPlain(value);
  return text === "" ? null : text;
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
    description: richTextToPlain(row.Description),
    category: asText(row.Category),
    status: asText(row.Status),
    owner: asText(row.Owner),
    issueType: row.IssueType,
    priority: row.Priority,
    severity: row.Severity,
    dateIdentified: asDate(row.DateIdentified),
    raisedBy: row.RaisedBy,
    reportAuthor: row.ReportAuthor,
    impactAnalysis: asPlain(row.ImpactAnalysis),
    recommendation: asPlain(row.Recommendation),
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
  /** The work packages the report covers; none means the whole breakdown. */
  workPackageIds: readonly number[];
  periodStart: string | null;
  periodEnd: string | null;
  /** Who may read the report: one shared with external members is drafted without Internal records. */
  visibilityScope: VisibilityScope;
}

/** Read everything a draft of this report type needs. */
export async function gatherReportSources(
  projectId: number,
  actorUserId: number,
  project: ProjectSourceRow,
  scope: ReportScope,
): Promise<ReportSources> {
  /**
   * An end stage report answers for one stage, so its Review of Products covers that stage alone.
   * Every other report that prints the roll-up — the end project report — answers for the whole
   * project and reads it unfiltered.
   */
  const reviewStageId = scope.reportType === "ESR" ? scope.stageId : null;
  /** A status pack reads the plan and the risk register only, so a project run without the method has one too. */
  const governed = scope.reportType !== "PSR";
  const none = Promise.resolve([] as never[]);

  const [
    wbs,
    issues,
    stages,
    tolerances,
    reviews,
    benefits,
    followOnActions,
    lessons,
    assignees,
    descriptions,
  ] = await Promise.all([
    getWbs(projectId, actorUserId),
    readAllPages(
      (page, pageSize) =>
        listRiskIssues({ q: undefined, dir: "asc", page }, actorUserId, projectId, {}, pageSize),
      PAGE_SIZE,
    ),
    governed ? listProjectStages(projectId, actorUserId) : none,
    governed ? listTolerances(projectId, actorUserId) : none,
    governed ? listReviewOfProducts(projectId, actorUserId, reviewStageId) : none,
    governed ? listProjectBenefits(projectId, actorUserId) : none,
    governed ? listFollowOnActions(projectId, actorUserId) : none,
    governed ? listLessons(projectId, actorUserId) : none,
    governed ? listProjectAssignees(projectId, actorUserId) : none,
    governed ? listAllProductDescriptions(projectId, actorUserId) : none,
  ]);

  const readable = (record: { visibilityScope?: VisibilityScope }) =>
    scope.visibilityScope === "Internal" || record.visibilityScope !== "Internal";
  const tree = buildWbs(wbs.items.filter(readable));
  const rollup = {
    mode: wbs.rollupMode,
    calendar: calendarFor(
      wbs.workingDays.mode,
      wbs.workingDays.workweekMask,
      wbs.workingDays.holidays,
    ),
  };
  const progressPct =
    tree.rootIds.length === 0
      ? null
      : Math.round(planProgress(tree, itemProgress(tree, rollup), rollup));
  const packageIds = new Map<number, number>();
  const workPackageOf = (id: number): number => {
    const cached = packageIds.get(id);
    if (cached !== undefined) return cached;
    const node = tree.nodes.get(id)!;
    const pkgId = node.parentId === null ? node.item.id : workPackageOf(node.parentId);
    packageIds.set(id, pkgId);
    return pkgId;
  };
  const describedAs = new Map(
    descriptions.map((row) => [
      row.keyDeliverableId,
      { status: row.status, targetDate: asDate(row.targetDate) },
    ]),
  );
  const everyItem: SourceDeliverable[] = tree.order.map((id) => {
    const node = tree.nodes.get(id)!;
    return {
      workPackageId: workPackageOf(id),
      reference: node.code,
      name: node.item.name,
      status: asText(node.item.status),
      notes: asText(node.item.note),
      stageId: null,
      isWorkPackage: node.depth === 1,
      isMilestone: node.item.isMilestone,
      actualDate: asDate(node.item.actualDate),
      deadline: asDate(node.item.end),
      description: describedAs.get(id) ?? null,
    };
  });
  const deliverables = withinWorkPackages(everyItem, scope.workPackageIds);

  const registerEntries = issues
    .filter((row) => readable({ visibilityScope: row.VisibilityScope }))
    .map(toRegisterEntry);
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
      baselineValue: asMeasurement(benefit.baselineValue),
      targetValue: asMeasurement(benefit.targetValue),
      achievedToDate: asMeasurement(benefit.achievedToDate),
      residualExpected: asMeasurement(benefit.residualExpected),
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
    progressPct,
  };
}
