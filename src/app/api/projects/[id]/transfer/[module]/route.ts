import { auth } from "@/lib/auth/provider";
import { refuseUnauthenticated, transferExportRoute } from "@/modules/transfer/export-route";

/** GET /api/projects/<id>/transfer/<module> — a saved copy of one module's records. */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; module: string }> },
): Promise<Response> {
  const session = await auth.getSession();
  if (session === null) return refuseUnauthenticated(request);
  return transferExportRoute(request, session, context);
}
