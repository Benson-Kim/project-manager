import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { orNotFound } from "@/lib/row-access";
import { QualityRegisterView } from "@/modules/governance/components/quality-register-view";
import { listAllProductDescriptions } from "@/modules/governance/repository/product-descriptions";
import {
  listQualityRecords,
  listReviewOfProducts,
} from "@/modules/governance/repository/quality-benefits";
import { listProjectStages } from "@/modules/governance/repository/stages-tolerances";
import { listDeliverableOptions } from "@/modules/key-deliverables/repository/key-deliverables";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { listStakeholderOptions } from "@/modules/stakeholders/repository/stakeholder-options";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.quality.title} — ${messages.app.name}`,
};

/** A register big enough for a project's whole set of products, risks and issues. */
const OPTION_PAGE_SIZE = 100;

/**
 * Governance -> Quality register. Like the stages page, it exists only while the project runs
 * under PRINCE2: a Standard project keeps no quality register, so the route is a 404 there
 * rather than an empty page the menu never offers.
 */
export default async function GovernanceQualityPage({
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

  const [records, review, stages, deliverables, stakeholders, issues, descriptions, allows] =
    await Promise.all([
      listQualityRecords(projectId, session.userId),
      listReviewOfProducts(projectId, session.userId),
      listProjectStages(projectId, session.userId),
      listDeliverableOptions(projectId, session.userId),
      listStakeholderOptions(projectId, session.userId),
      listRiskIssues(
        { q: undefined, dir: "asc", page: 1 },
        session.userId,
        projectId,
        {},
        OPTION_PAGE_SIZE,
      ),
      listAllProductDescriptions(projectId, session.userId),
      getProjectPermissions(projectId, session.userId),
    ]);

  return (
    <>
      <PageHeader title={messages.governance.quality.title} />
      <div className="mt-3">
        <QualityRegisterView
          projectId={projectId}
          records={records}
          descriptions={Object.fromEntries(
            descriptions.map((row) => [row.keyDeliverableId, row.status]),
          )}
          review={review}
          deliverables={deliverables}
          stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
          stakeholders={stakeholders.map((person) => ({
            id: person.stakeholderId,
            label: person.name,
          }))}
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
