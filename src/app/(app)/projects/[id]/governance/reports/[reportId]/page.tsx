import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { GovernanceReportEditor } from "@/modules/governance/components/governance-report-editor";
import { buildReportDocument } from "@/modules/governance/exports/report-document";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { getGovernanceReport } from "@/modules/governance/repository/reports";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { getProjectCached } from "../../../get-project";
import { parseProjectId } from "../../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.reports.title} — ${messages.app.name}`,
};

/**
 * One governance report, open for editing. A report of another project is a 404 here, as it is
 * on the download routes, so the page never says which reports exist elsewhere.
 */
export default async function GovernanceReportPage({
  params,
}: {
  params: Promise<{ id: string; reportId: string }>;
}) {
  const session = await auth.requireSession();
  const { id, reportId } = await params;
  const projectId = parseProjectId(id);
  const parsedReportId = parseProjectId(reportId);
  if (projectId === null || parsedReportId === null) notFound();

  const project = await orNotFound(getProjectCached(projectId, session.userId));
  if (project.GovernanceMode !== "PRINCE2") notFound();

  const [bundle, settings, allows] = await Promise.all([
    getGovernanceReport(parsedReportId, session.userId).catch(() => null),
    getGovernanceSettings(session.userId),
    getProjectPermissions(projectId, session.userId),
  ]);
  if (bundle === null || bundle.report.projectId !== projectId) notFound();

  const preview = buildReportDocument(
    bundle.report,
    settings,
    bundle.revisions,
    bundle.approvals,
    bundle.distribution,
  );

  return (
    <>
      <PageHeader title={bundle.report.title} />
      <div className="mt-3">
        <GovernanceReportEditor
          projectId={projectId}
          report={bundle.report}
          revisions={bundle.revisions}
          approvals={bundle.approvals}
          distribution={bundle.distribution}
          preview={preview.blocks}
          canEdit={allows("governance:update")}
        />
      </div>
    </>
  );
}
