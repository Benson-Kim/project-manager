import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { orNotFound } from "@/lib/row-access";
import { viewerToday } from "@/lib/viewer-day";
import { projectToken } from "@/modules/governance/domain/doc-number";
import { GovernanceReportsHub } from "@/modules/governance/components/governance-reports-hub";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { listGovernanceReports } from "@/modules/governance/repository/reports";
import { reportTypesFor } from "@/modules/governance/schemas/report";
import { listDeliverableOptions } from "@/modules/key-deliverables/repository/key-deliverables";
import { listProjectStages } from "@/modules/governance/repository/stages-tolerances";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.reports.title} — ${messages.app.name}`,
};

/** A register big enough for a project's whole set of risks and issues. */
const OPTION_PAGE_SIZE = 100;

/**
 * Governance -> Governance reports. A PRINCE2 project issues every management document here; a
 * Standard project issues status packs only, and reads no stage register to offer them. The
 * management documents a project kept from when it ran PRINCE2 stay stored but are not listed.
 */
export default async function GovernanceReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const project = await orNotFound(getProjectCached(projectId, session.userId));
  const prince2 = project.GovernanceMode === "PRINCE2";
  const reportTypes = reportTypesFor(project.GovernanceMode);

  const [reports, stages, workPackages, issues, settings, allows, today] = await Promise.all([
    listGovernanceReports(projectId, session.userId),
    prince2 ? listProjectStages(projectId, session.userId) : Promise.resolve([]),
    listDeliverableOptions(projectId, session.userId, { workPackagesOnly: true }),
    listRiskIssues(
      { q: undefined, dir: "asc", page: 1 },
      session.userId,
      projectId,
      {},
      OPTION_PAGE_SIZE,
    ),
    getGovernanceSettings(session.userId),
    getProjectPermissions(projectId, session.userId),
    viewerToday(),
  ]);

  return (
    <GovernanceReportsHub
      projectId={projectId}
      reports={reports.filter((row) => reportTypes.includes(row.reportType))}
      reportTypes={reportTypes}
      stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
      workPackages={workPackages}
      registerEntries={issues.map((issue) => ({
        id: issue.RiskIssueId,
        label: richTextToPlain(issue.Description) || String(issue.RiskIssueId),
      }))}
      documentNumberPattern={settings.documentNumberPattern}
      documentPrefix={settings.documentPrefix}
      projectToken={projectToken(project.ProjectCode, project.ProjectName)}
      canCreate={allows("governance:create")}
      startOpen={query.new === "1"}
      startType={typeof query.type === "string" ? query.type : undefined}
      canDelete={allows("governance:delete")}
      today={today}
    />
  );
}
