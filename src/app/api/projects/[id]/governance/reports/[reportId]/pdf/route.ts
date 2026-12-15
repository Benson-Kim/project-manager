import { auth } from "@/lib/auth/provider";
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
  const session = await auth.getSession();
  if (session === null) return refuseUnauthenticated(request);
  return governanceReportPdfRoute(request, session, context);
}
