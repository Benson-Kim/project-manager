import type { Session } from "@/lib/auth/types";
import { contentDisposition } from "@/lib/file-names";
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

/** A 32-bit positive id, which is what every route parameter here must be. */
const ID_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_ID = 2_147_483_647;

export function parseRouteId(raw: string): number | null {
  if (!ID_PATTERN.test(raw)) return null;
  const value = Number(raw);
  return value <= MAX_ID ? value : null;
}

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function refuse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** The file name a download carries: the document number, which is unique inside its project. */
function fileNameFor(documentNumber: string, extension: string): string {
  const stem = documentNumber.replace(/[\\/:*?"<>|]/g, "-").slice(0, 120) || "report";
  return `${stem}.${extension}`;
}

async function respond(
  session: Session,
  projectRaw: string,
  reportRaw: string,
  format: "docx" | "pdf",
): Promise<Response> {
  const projectId = parseRouteId(projectRaw);
  const reportId = parseRouteId(reportRaw);
  if (projectId === null || reportId === null) {
    return refuse(404, "NOT_FOUND", "Report not found");
  }

  let bundle: Awaited<ReturnType<typeof getGovernanceReport>>;
  try {
    bundle = await getGovernanceReport(reportId, session.userId);
  } catch {
    // A report the actor cannot reach, and a report that is not there, answer the same way.
    return refuse(404, "NOT_FOUND", "Report not found");
  }
  if (bundle === null || bundle.report.projectId !== projectId) {
    return refuse(404, "NOT_FOUND", "Report not found");
  }

  const settings = await getGovernanceSettings(session.userId);
  const { report, revisions, approvals, distribution } = bundle;
  const body =
    format === "docx"
      ? renderReportDocx(report, settings, revisions, approvals, distribution)
      : renderReportPdf(report, settings, revisions, approvals, distribution);

  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": format === "docx" ? DOCX_TYPE : "application/pdf",
      "Content-Disposition": contentDisposition(fileNameFor(report.documentNumber, format)),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "frame-ancestors 'none'",
    },
  });
}

/** The 401 a route answers when nobody is signed in. */
export function refuseUnauthenticated(): Response {
  return refuse(401, "UNAUTHENTICATED", "Sign in to download this report");
}

/** GET the Word file of one report, for a session the route has already established. */
export function governanceReportDocxRoute(
  session: Session,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  return context.params.then(({ id, reportId }) => respond(session, id, reportId, "docx"));
}

/** GET the A4 PDF of one report, for a session the route has already established. */
export function governanceReportPdfRoute(
  session: Session,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  return context.params.then(({ id, reportId }) => respond(session, id, reportId, "pdf"));
}
