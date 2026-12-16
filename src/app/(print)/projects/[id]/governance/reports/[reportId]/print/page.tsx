import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { parseProjectId } from "@/app/(app)/projects/[id]/project-id";
import { PrintButton } from "@/components/ui/print-button";
import { PrintPageBar } from "@/components/ui/print-page-bar";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { ReportBlocksView } from "@/modules/governance/components/report-blocks-view";
import { reportPages } from "@/modules/governance/exports/pdf-report";
import { buildReportDocument } from "@/modules/governance/exports/report-document";
import { getGovernanceSettings } from "@/modules/governance/repository/governance-settings";
import { getGovernanceReport } from "@/modules/governance/repository/reports";

const R = messages.governance.reports;

export const metadata: Metadata = {
  title: `${R.printView} — ${messages.app.name}`,
};

/**
 * The print view of one governance report. It renders the same block list the Word and PDF
 * exports render, so a board member who prints from the browser gets the document the file
 * would have given them.
 *
 * A report of another project, or one the actor cannot reach, is a 404 here as it is on the
 * download routes: the page never says which reports exist elsewhere.
 */
export default async function GovernanceReportPrintPage({
  params,
}: {
  params: Promise<{ id: string; reportId: string }>;
}) {
  const session = await auth.requireSession();
  const { id, reportId } = await params;
  const projectId = parseProjectId(id);
  const parsedReportId = parseProjectId(reportId);
  if (projectId === null || parsedReportId === null) notFound();

  const [bundle, settings] = await Promise.all([
    orNotFound(getGovernanceReport(parsedReportId, session.userId)),
    getGovernanceSettings(session.userId),
  ]);
  if (bundle === null || bundle.report.projectId !== projectId) notFound();
  const document = buildReportDocument(
    bundle.report,
    settings,
    bundle.revisions,
    bundle.approvals,
    bundle.distribution,
  );

  return (
    <main className="mx-auto max-w-[210mm] p-6 print:p-0">
      <PrintPageBar
        backHref={`/projects/${projectId}/governance/reports/${parsedReportId}`}
        backLabel={R.backToReport}
        backTestId="report-print-back"
        sticky
      >
        <PrintButton label={R.print} testId="report-print" />
      </PrintPageBar>
      <ReportBlocksView blocks={document.blocks} pages={reportPages(document)} />
    </main>
  );
}
