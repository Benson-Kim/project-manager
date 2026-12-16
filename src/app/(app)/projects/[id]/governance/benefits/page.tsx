import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { orNotFound } from "@/lib/row-access";
import { BenefitsView } from "@/modules/governance/components/benefits-view";
import {
  listFollowOnActions,
  listProjectBenefits,
} from "@/modules/governance/repository/quality-benefits";
import { listProjectStages } from "@/modules/governance/repository/stages-tolerances";
import { listObjectives } from "@/modules/objectives/repository/objectives";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { listStakeholderOptions } from "@/modules/stakeholders/repository/stakeholder-options";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.benefits.title} — ${messages.app.name}`,
};

/** A register big enough for a project's whole set of objectives, risks and issues. */
const OPTION_PAGE_SIZE = 100;

/**
 * Governance -> Benefits and follow-on actions. Like the rest of the governance group, the page
 * exists only while the project runs under PRINCE2, so the route is a 404 on a Standard project
 * rather than an empty page the menu never offers.
 */
export default async function GovernanceBenefitsPage({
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

  const [benefits, actions, objectives, stakeholders, stages, issues, allows] = await Promise.all([
    listProjectBenefits(projectId, session.userId),
    listFollowOnActions(projectId, session.userId),
    listObjectives(
      { q: undefined, dir: "asc", page: 1 },
      session.userId,
      projectId,
      OPTION_PAGE_SIZE,
    ),
    listStakeholderOptions(projectId, session.userId),
    listProjectStages(projectId, session.userId),
    listRiskIssues(
      { q: undefined, dir: "asc", page: 1 },
      session.userId,
      projectId,
      {},
      OPTION_PAGE_SIZE,
    ),
    getProjectPermissions(projectId, session.userId),
  ]);

  return (
    <>
      <PageHeader title={messages.governance.benefits.title} />
      <div className="mt-3">
        <BenefitsView
          projectId={projectId}
          benefits={benefits}
          actions={actions}
          objectives={objectives.map((objective) => ({
            id: objective.ObjectiveId,
            label: objective.ObjectiveText ?? String(objective.ObjectiveId),
          }))}
          stakeholders={stakeholders.map((person) => ({
            id: person.stakeholderId,
            label: person.name,
          }))}
          stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
          issues={issues.map((issue) => ({
            id: issue.RiskIssueId,
            label: richTextToPlain(issue.Description) || String(issue.RiskIssueId),
          }))}
          canCreate={allows("governance:create")}
          canEdit={allows("governance:update")}
          canDelete={allows("governance:delete")}
        />
      </div>
    </>
  );
}
