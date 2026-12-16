import { auth } from "@/lib/auth/provider";
import { failedDownload } from "@/lib/download-refusal";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import {
  governanceReportPdfRoute,
  refuseUnauthenticated,
} from "@/modules/governance/exports/report-route";

/** GET /api/projects/<id>/governance/reports/<reportId>/pdf — the A4 PDF of one report. */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; reportId: string }> },
): Promise<Response> {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (session === null) return refuseUnauthenticated(request);
      enrichRequestContext({ userId: session.userId });
      return await governanceReportPdfRoute(request, session, context);
    } catch (err) {
      return failedDownload(request, "report.pdf", err);
    }
  });
}
