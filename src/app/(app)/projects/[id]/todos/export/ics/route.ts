import { auth } from "@/lib/auth/provider";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { viewerToday } from "@/lib/viewer-day";
import { todoIcsResponse } from "@/modules/calendar-sync/ics-response";
import { parseProjectId } from "../../../project-id";

/** GET /projects/<id>/todos/export/ics: one of the project's to-dos, or its calendar month, as .ics. */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) return refuseDownload(request, 401);
      enrichRequestContext({ userId: session.userId });
      const projectId = parseProjectId((await params).id);
      if (projectId === null) return refuseDownload(request, 404);
      return await todoIcsResponse({
        userId: session.userId,
        request,
        today: await viewerToday(),
        projectId,
        fileStem: `todos-${projectId}`,
      });
    } catch (err) {
      return failedDownload(request, "project-todos-ics", err);
    }
  });
}
