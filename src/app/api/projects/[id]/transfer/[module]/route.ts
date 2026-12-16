import { auth } from "@/lib/auth/provider";
import { failedDownload } from "@/lib/download-refusal";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { refuseUnauthenticated, transferExportRoute } from "@/modules/transfer/export-route";

/** GET /api/projects/<id>/transfer/<module> — a saved copy of one module's records. */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; module: string }> },
): Promise<Response> {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (session === null) return refuseUnauthenticated(request);
      enrichRequestContext({ userId: session.userId });
      return await transferExportRoute(request, session, context);
    } catch (err) {
      return failedDownload(request, "transfer", err);
    }
  });
}
