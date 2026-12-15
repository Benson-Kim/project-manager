import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { reportPages } from "@/modules/governance/exports/pdf-report";
import { GovernanceReportEditor } from "@/modules/governance/components/governance-report-editor";
import { buildReportDocument } from "@/modules/governance/exports/report-document";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { getGovernanceReport } from "@/modules/governance/repository/reports";
import { reportTypesFor } from "@/modules/governance/schemas/report";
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
  const [bundle, settings, allows] = await Promise.all([
    getGovernanceReport(parsedReportId, session.userId).catch(() => null),
    getGovernanceSettings(session.userId),
    getProjectPermissions(projectId, session.userId),
  ]);
  if (bundle === null || bundle.report.projectId !== projectId) notFound();
  if (!reportTypesFor(project.GovernanceMode).includes(bundle.report.reportType)) notFound();

  const preview = buildReportDocument(
    bundle.report,
    settings,
    bundle.revisions,
    bundle.approvals,
    bundle.distribution,
  );

  return (
    <>
      <div>
        <GovernanceReportEditor
          projectId={projectId}
          report={bundle.report}
          revisions={bundle.revisions}
          approvals={bundle.approvals}
          distribution={bundle.distribution}
          preview={preview.blocks}
          previewPages={reportPages(preview)}
          canEdit={allows("governance:update")}
        />
      </div>
    </>
  );
}
