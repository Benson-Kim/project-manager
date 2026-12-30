import { qualityCriteriaFor } from "../domain/quality-criteria";
import { buildReportDraftFromRegisters, emptySources } from "../domain/report-prefill";
import type { GovernanceSettings } from "../schemas/settings";
import type {
  GovernanceReportDetail,
  ReportApproval,
  ReportBody,
  ReportDistribution,
  ReportRevision,
  ReportType,
} from "../schemas/report";

/** Fixtures the export tests share, so each one says only what it is about. */

export const testSettings: GovernanceSettings = {
  defaultGovernanceMode: "PRINCE2",
  documentPrefix: "",
  documentNumberPattern: "{PREFIX}-{PROJECT}-{CODE}-{SEQ}",
  documentLinkBase: "",
  reportFooterNotice: "Note: This document is only valid on the day it was printed.",
  includeOverviewAdviceByDefault: false,
  rowVer: 1,
};

/** A body of the given type with every section at its first-draft value. */
export function draftBodyOf<T extends ReportType>(
  reportType: T,
): Extract<ReportBody, { reportType: T }> {
  const body = buildReportDraftFromRegisters(reportType, emptySources("Atlas"));
  return {
    ...body,
    overview: { ...body.overview, qualityCriteria: qualityCriteriaFor(reportType) },
  } as Extract<ReportBody, { reportType: T }>;
}

export function testReport(
  reportType: ReportType,
  overrides: Partial<GovernanceReportDetail> = {},
): GovernanceReportDetail {
  return {
    reportId: 7,
    projectId: 3,
    projectName: "Atlas",
    projectCode: null,
    reportType,
    stageId: null,
    stageName: null,
    workPackages: [],
    riskIssueId: null,
    riskIssueDescription: null,
    title: `${reportType} for Atlas`,
    documentNumber: `Atlas-${reportType}-0001`,
    versionLabel: "0.1",
    releaseState: "Draft",
    overallRag: "Green",
    visibilityScope: "Shared",
    reportDate: "2026-12-09",
    periodStart: null,
    periodEnd: null,
    nextRevisionDate: null,
    authorUserId: 1,
    authorName: "A Author",
    ownerName: null,
    ownerPersonId: null,
    clientName: null,
    documentLink: null,
    body: draftBodyOf(reportType),
    snapshot: null,
    finalizedAtUtc: null,
    finalizedByUserId: null,
    rowVer: 1,
    ...overrides,
  };
}

export const testRevisions: ReportRevision[] = [
  {
    revisionId: 1,
    reportId: 7,
    revisionDate: "2026-12-09",
    previousRevisionDate: null,
    summaryOfChanges: "First draft",
    changesMarked: null,
    versionLabel: "0.1",
    sortOrder: 0,
  },
];

export const testApprovals: ReportApproval[] = [
  {
    approvalId: 1,
    reportId: 7,
    approverUserId: null,
    personId: null,
    name: "B Board",
    title: "Executive",
    signatureText: null,
    approvalStatus: "Pending",
    dateOfIssue: null,
    versionLabel: "0.1",
    sortOrder: 0,
  },
];

export const testDistribution: ReportDistribution[] = [
  {
    distributionId: 1,
    reportId: 7,
    stakeholderId: null,
    personId: null,
    name: "C Client",
    title: "Senior User",
    dateOfIssue: null,
    versionLabel: "0.1",
    sortOrder: 0,
  },
];
