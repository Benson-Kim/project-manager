import { auth } from "@/lib/auth/provider";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { flattenSearchParams } from "@/lib/list-params";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { todoCsvResponse } from "@/modules/todo-items/export-response";
import { filteredProjectId, parseProjectFilter } from "@/modules/projects/project-options";
import { listProjectOptions } from "@/modules/projects/repository/projects";

/** GET /todo/export: the signed-in person's to-dos, as /todo lists them, as CSV. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) return refuseDownload(request, 401);
      enrichRequestContext({ userId: session.userId });
      const url = new URL(request.url);
      const flat = flattenSearchParams(Object.fromEntries(url.searchParams));
      const projectFilter = parseProjectFilter(
        flat.project,
        await listProjectOptions(session.userId),
      );
      return await todoCsvResponse({
        userId: session.userId,
        request,
        projectId: filteredProjectId(projectFilter),
        filters: { withoutProject: projectFilter.kind === "none" },
        fileName: "todos.csv",
      });
    } catch (err) {
      return failedDownload(request, "todo-csv", err);
    }
  });
}
