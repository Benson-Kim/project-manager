import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { GovernanceReportsHub } from "@/modules/governance/components/governance-reports-hub";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { listGovernanceReports } from "@/modules/governance/repository/reports";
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
 * Governance -> Governance reports. Like the other PRINCE2 surfaces it exists only while the
 * project runs under PRINCE2: a Standard project issues no management documents, so the route is
 * a 404 there rather than an empty page the menu never offers.
 */
export default async function GovernanceReportsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const project = await orNotFound(getProjectCached(projectId, session.userId));
  if (project.GovernanceMode !== "PRINCE2") notFound();

  const [reports, stages, deliverables, issues, settings, allows] = await Promise.all([
    listGovernanceReports(projectId, session.userId),
    listProjectStages(projectId, session.userId),
    listDeliverableOptions(projectId, session.userId),
    listRiskIssues(
      { q: undefined, dir: "asc", page: 1 },
      session.userId,
      projectId,
      {},
      OPTION_PAGE_SIZE,
    ),
    getGovernanceSettings(session.userId),
    getProjectPermissions(projectId, session.userId),
  ]);

  return (
    <>
      <PageHeader title={messages.governance.reports.title} />
      <div className="mt-3">
        <GovernanceReportsHub
          projectId={projectId}
          reports={reports}
          stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
          workPackages={deliverables}
          registerEntries={issues.map((issue) => ({
            id: issue.RiskIssueId,
            label: issue.Description ?? String(issue.RiskIssueId),
          }))}
          documentNumberPattern={settings.documentNumberPattern}
          documentPrefix={settings.documentPrefix}
          projectToken={project.ProjectCode ?? project.ProjectName}
          canCreate={allows("governance:create")}
          canDelete={allows("governance:delete")}
        />
      </div>
    </>
  );
}
