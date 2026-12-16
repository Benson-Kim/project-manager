import { auth } from "@/lib/auth/provider";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { todoCsvResponse } from "@/modules/todo-items/export-response";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/todos/export: the project's to-dos, as its list shows them, as CSV. A project
 * the actor cannot open answers 404, as a missing one does. The file name comes from the id only.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) return refuseDownload(request, 401);
      enrichRequestContext({ userId: session.userId });
      const projectId = parseProjectId((await params).id);
      if (projectId === null) return refuseDownload(request, 404);
      return await todoCsvResponse({
        userId: session.userId,
        request,
        projectId,
        filters: {},
        fileName: `todos-${projectId}.csv`,
      });
    } catch (err) {
      return failedDownload(request, "project-todos-csv", err);
    }
  });
}
