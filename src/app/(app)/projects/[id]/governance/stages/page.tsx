import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { listDecisionOptions } from "@/modules/decisions/repository/decisions";
import { StagesTolerancesView } from "@/modules/governance/components/stages-tolerances-view";
import { TransferControls } from "@/modules/transfer/components/transfer-controls";
import {
  importGovernanceAction,
  previewGovernanceImportAction,
} from "@/modules/governance/actions/transfer";
import {
  listProjectStages,
  listTolerances,
} from "@/modules/governance/repository/stages-tolerances";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.stages.title} — ${messages.app.name}`,
};

/**
 * Governance -> Stages & tolerances. The page exists only while the project runs under PRINCE2:
 * a Standard project has no stages, so the route is a 404 there rather than an empty page the
 * menu never offers.
 */
export default async function GovernanceStagesPage({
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

  const [stages, tolerances, decisions, allows] = await Promise.all([
    listProjectStages(projectId, session.userId),
    listTolerances(projectId, session.userId),
    listDecisionOptions(projectId, session.userId),
    getProjectPermissions(projectId, session.userId),
  ]);

  return (
    <>
      <PageHeader
        title={messages.governance.stages.title}
        action={
          <div className="flex gap-2">
            <TransferControls
              projectId={projectId}
              module="governance"
              canImport={allows("governance:create")}
              preview={previewGovernanceImportAction}
              apply={importGovernanceAction}
            />
          </div>
        }
      />
      <div className="mt-3">
        <StagesTolerancesView
          projectId={projectId}
          stages={stages}
          tolerances={tolerances}
          decisions={decisions}
          canCreate={allows("governance:create")}
          canEdit={allows("governance:update")}
          canDelete={allows("governance:delete")}
        />
      </div>
    </>
  );
}
