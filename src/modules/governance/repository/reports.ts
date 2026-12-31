import { execProc, execProcSets } from "@/lib/db";
import { readAllPages } from "./paging";
import {
  governanceReportDetailRowSchema,
  governanceReportRowSchema,
  portfolioReportRowSchema,
  portfolioStageHealthRowSchema,
  reportApprovalRowSchema,
  reportDistributionRowSchema,
  reportRevisionRowSchema,
  serialiseReportBody,
  reportSnapshotSchema,
  type CreateReportParsed,
  type DeleteReportParsed,
  type FinalizeReportParsed,
  type GovernanceReport,
  type GovernanceReportDetail,
  type PortfolioReport,
  type PortfolioStageHealth,
  type ReportApproval,
  type ReportDistribution,
  type ReportRevision,
  type ReportType,
  type SetApprovalsParsed,
  type SetDistributionParsed,
  type UpdateReportParsed,
} from "../schemas/report";

/**
 * Governance reports repository (ADR-0002) — stored procedures only, every row zod-parsed at the
 * boundary. Each function takes already-parsed input and never re-parses it. The procs decide who
 * may write: a report needs the project's Manager, as the rest of the governance registers do.
 */

/** A list page large enough for a project's whole set of documents. */
const PAGE_SIZE = 100;

/** One report with its cover block: the revision history, the approvals and the distribution. */
export interface GovernanceReportBundle {
  report: GovernanceReportDetail;
  revisions: ReportRevision[];
  approvals: ReportApproval[];
  distribution: ReportDistribution[];
}

export async function listGovernanceReports(
  projectId: number,
  actorUserId: number,
  filters: { reportType?: ReportType | null; releaseState?: "Draft" | "Final" | null } = {},
): Promise<GovernanceReport[]> {
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, pageSize) =>
      execProc("usp_GovernanceReport_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        ReportType: filters.reportType ?? null,
        ReleaseState: filters.releaseState ?? null,
        SortBy: "ReportDate",
        SortDir: "desc",
        Page: page,
        PageSize: pageSize,
      }),
    PAGE_SIZE,
  );
  return rows.map((row) => governanceReportRowSchema.parse(row));
}

/** One report and everything its cover block prints, in one round trip. */
export async function getGovernanceReport(
  reportId: number,
  actorUserId: number,
): Promise<GovernanceReportBundle | null> {
  const sets = await execProcSets("usp_GovernanceReport_GetById", {
    ReportId: reportId,
    ActorUserId: actorUserId,
  });
  const [reportRows = [], revisionRows = [], approvalRows = [], distributionRows = []] = sets;
  if (reportRows.length === 0) return null;
  return {
    report: governanceReportDetailRowSchema.parse(reportRows[0]),
    revisions: revisionRows.map((row) => reportRevisionRowSchema.parse(row)),
    approvals: approvalRows.map((row) => reportApprovalRowSchema.parse(row)),
    distribution: distributionRows.map((row) => reportDistributionRowSchema.parse(row)),
  };
}

export async function createGovernanceReport(
  input: CreateReportParsed,
  actorUserId: number,
): Promise<GovernanceReport> {
  const rows = await execProc("usp_GovernanceReport_CreateDraft", {
    ProjectId: input.projectId,
    ReportType: input.reportType,
    Title: input.title,
    ReportDate: input.reportDate,
    BodyJson: serialiseReportBody(input.body),
    StageId: input.stageId,
    WorkPackageIdsJson: JSON.stringify(input.workPackageIds),
    RiskIssueId: input.riskIssueId,
    PeriodStart: input.periodStart,
    PeriodEnd: input.periodEnd,
    NextRevisionDate: input.nextRevisionDate,
    OwnerName: input.ownerName,
    OwnerPersonId: input.ownerPersonId ?? null,
    ClientName: input.clientName,
    DocumentLink: input.documentLink,
    OverallRag: input.overallRag,
    VisibilityScope: input.visibilityScope,
    ActorUserId: actorUserId,
  });
  return governanceReportRowSchema.parse(rows[0]);
}

export async function updateGovernanceReport(
  input: UpdateReportParsed,
  actorUserId: number,
): Promise<GovernanceReport> {
  const rows = await execProc("usp_GovernanceReport_Update", {
    ReportId: input.reportId,
    RowVer: input.rowVer,
    Title: input.title,
    ReportDate: input.reportDate,
    BodyJson: serialiseReportBody(input.body),
    StageId: input.stageId,
    WorkPackageIdsJson:
      input.workPackageIds === undefined ? null : JSON.stringify(input.workPackageIds),
    RiskIssueId: input.riskIssueId,
    PeriodStart: input.periodStart,
    PeriodEnd: input.periodEnd,
    NextRevisionDate: input.nextRevisionDate,
    VersionLabel: input.versionLabel,
    OwnerName: input.ownerName,
    OwnerPersonId: input.ownerPersonId ?? null,
    ClientName: input.clientName,
    DocumentLink: input.documentLink,
    OverallRag: input.overallRag,
    VisibilityScope: input.visibilityScope,
    ActorUserId: actorUserId,
  });
  return governanceReportRowSchema.parse(rows[0]);
}

/**
 * Release a report as Final. The snapshot is the body as it stands: the draft builder has already
 * folded the registers into it, so freezing the body freezes what the registers said, and the
 * exports read the snapshot from here on.
 */
export async function finalizeGovernanceReport(
  input: FinalizeReportParsed,
  actorUserId: number,
  body: GovernanceReportDetail["body"],
  capturedAtUtc: string,
): Promise<GovernanceReport> {
  const snapshot = reportSnapshotSchema.parse({ capturedAtUtc, body });
  const rows = await execProc("usp_GovernanceReport_Finalize", {
    ReportId: input.reportId,
    RowVer: input.rowVer,
    SnapshotJson: JSON.stringify(snapshot),
    VersionLabel: input.versionLabel,
    SummaryOfChanges: input.summaryOfChanges,
    ActorUserId: actorUserId,
  });
  return governanceReportRowSchema.parse(rows[0]);
}

export async function setReportApprovals(
  input: SetApprovalsParsed,
  actorUserId: number,
): Promise<ReportApproval[]> {
  const rows = await execProc("usp_GovernanceReport_SetApprovals", {
    ReportId: input.reportId,
    ApprovalsJson: JSON.stringify(input.approvals),
    ActorUserId: actorUserId,
  });
  return rows.map((row) => reportApprovalRowSchema.parse(row));
}

export async function setReportDistribution(
  input: SetDistributionParsed,
  actorUserId: number,
): Promise<ReportDistribution[]> {
  const rows = await execProc("usp_GovernanceReport_SetDistribution", {
    ReportId: input.reportId,
    DistributionJson: JSON.stringify(input.recipients),
    ActorUserId: actorUserId,
  });
  return rows.map((row) => reportDistributionRowSchema.parse(row));
}

export async function deleteGovernanceReport(
  input: DeleteReportParsed,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_GovernanceReport_Delete", {
    ReportId: input.reportId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}

/**
 * The documents the actor has a part in, across every project they can reach. The proc takes no
 * project at all: it filters by what the actor can read.
 */
export async function listPortfolioReports(
  actorUserId: number,
  pageSize: number = PAGE_SIZE,
): Promise<PortfolioReport[]> {
  const capped = Math.min(Math.max(1, pageSize), PAGE_SIZE);
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, size) =>
      execProc("usp_GovernanceReport_ListPortfolio", {
        ActorUserId: actorUserId,
        Page: page,
        PageSize: size,
      }),
    capped,
  );
  return rows.map((row) => portfolioReportRowSchema.parse(row));
}

/** Where each PRINCE2 project the actor can reach has got to, one row a project. */
export async function listPortfolioStageHealth(
  actorUserId: number,
  pageSize: number = PAGE_SIZE,
): Promise<PortfolioStageHealth[]> {
  const capped = Math.min(Math.max(1, pageSize), PAGE_SIZE);
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, size) =>
      execProc("usp_ProjectStage_ListPortfolio", {
        ActorUserId: actorUserId,
        Page: page,
        PageSize: size,
      }),
    capped,
  );
  return rows.map((row) => portfolioStageHealthRowSchema.parse(row));
}
