import type { Session } from "@/lib/auth/types";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { contentDisposition } from "@/lib/file-names";
import { fileReply } from "@/lib/http-replies";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { getGovernanceSettings } from "../repository/governance-settings";
import { getGovernanceReport } from "../repository/reports";
import { renderReportDocx } from "./docx-report";
import { renderReportPdf } from "./pdf-report";

/**
 * The two download routes a report has. Both ask the same four questions in the same order — is
 * there a session, is the id a real one, may this person read the report, and is the project the
 * one in the path — and then hand back bytes with the headers a download needs: never rendered in
 * the app's own frame, never cached, never sniffed into something else.
 *
 * A report nobody may read answers 404 rather than 403, so the route cannot be used to find out
 * which projects exist.
 */

export function parseRouteId(raw: string): number | null {
  return parsePositiveInt32(raw);
}

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The file name a download carries: the document number, which is unique inside its project. */
function fileNameFor(documentNumber: string, extension: string): string {
  const stem = documentNumber.replace(/[\\/:*?"<>|]/g, "-").slice(0, 120) || "report";
  return `${stem}.${extension}`;
}

async function respond(
  request: Request,
  session: Session,
  projectRaw: string,
  reportRaw: string,
  format: "docx" | "pdf",
): Promise<Response> {
  const projectId = parseRouteId(projectRaw);
  const reportId = parseRouteId(reportRaw);
  if (projectId === null || reportId === null) {
    return refuseDownload(request, 404);
  }

  try {
    const [bundle, settings] = await Promise.all([
      getGovernanceReport(reportId, session.userId),
      getGovernanceSettings(session.userId),
    ]);
    if (bundle === null || bundle.report.projectId !== projectId) {
      return refuseDownload(request, 404);
    }

    const { report, revisions, approvals, distribution } = bundle;
    const body =
      format === "docx"
        ? renderReportDocx(report, settings, revisions, approvals, distribution)
        : renderReportPdf(report, settings, revisions, approvals, distribution);

    return fileReply(new Uint8Array(body), {
      contentType: format === "docx" ? DOCX_TYPE : "application/pdf",
      disposition: contentDisposition(fileNameFor(report.documentNumber, format)),
    });
  } catch (err) {
    return failedDownload(request, `report.${format}`, err);
  }
}

/** The 401 a route answers when nobody is signed in. */
export function refuseUnauthenticated(request: Request): Response {
  return refuseDownload(request, 401);
}

/** GET the Word file of one report, for a session the route has already established. */
export function governanceReportDocxRoute(
  request: Request,
  session: Session,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  return context.params.then(({ id, reportId }) => respond(request, session, id, reportId, "docx"));
}

/** GET the A4 PDF of one report, for a session the route has already established. */
export function governanceReportPdfRoute(
  request: Request,
  session: Session,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  return context.params.then(({ id, reportId }) => respond(request, session, id, reportId, "pdf"));
}
