import { auth } from "@/lib/auth/provider";
import { flattenSearchParams } from "@/lib/list-params";
import { todoCsvResponse } from "@/modules/todo-items/export-response";
import { filteredProjectId, parseProjectFilter } from "@/modules/projects/project-options";
import { listProjectOptions } from "@/modules/projects/repository/projects";

/** GET /todo/export: the signed-in person's to-dos, as /todo lists them, as CSV. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.getSession();
  if (!session)
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  const url = new URL(request.url);
  const flat = flattenSearchParams(Object.fromEntries(url.searchParams));
  const projectFilter = parseProjectFilter(flat.project, await listProjectOptions(session.userId));
  return todoCsvResponse({
    userId: session.userId,
    url,
    projectId: filteredProjectId(projectFilter),
    filters: { withoutProject: projectFilter.kind === "none" },
    fileName: "todos.csv",
  });
}
