/** Every address a governance report has, built in one place. */

import type { ReportType } from "../schemas/report";

export function governanceReportsHref(projectId: number): string {
  return `/projects/${projectId}/governance/reports`;
}

/** The reports page with its start form already open, on one type when it is named. */
export function newGovernanceReportHref(projectId: number, reportType?: ReportType): string {
  const type = reportType === undefined ? "" : `&type=${reportType}`;
  return `${governanceReportsHref(projectId)}?new=1${type}`;
}

export function governanceReportHref(projectId: number, reportId: number): string {
  return `${governanceReportsHref(projectId)}/${reportId}`;
}

export function governanceReportDownloadHref(
  projectId: number,
  reportId: number,
  format: "docx" | "pdf",
): string {
  return `/api/projects/${projectId}/governance/reports/${reportId}/${format}`;
}
