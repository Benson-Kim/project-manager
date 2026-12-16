import { auth } from "@/lib/auth/provider";
import { failedDownload } from "@/lib/download-refusal";
import {
  governanceReportDocxRoute,
  refuseUnauthenticated,
} from "@/modules/governance/exports/report-route";

/** GET /api/projects/<id>/governance/reports/<reportId>/docx — the Word file of one report. */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  try {
    const session = await auth.getSession();
    if (session === null) return refuseUnauthenticated(request);
    return await governanceReportDocxRoute(request, session, context);
  } catch (err) {
    return failedDownload(request, "report.docx", err);
  }
}
