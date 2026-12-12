import { auth } from "@/lib/auth/provider";
import { todoCsvResponse } from "@/modules/todo-items/export-response";
import { parseProjectId } from "../../project-id";

/**
 * GET /projects/<id>/todos/export: the project's to-dos, as its list shows them, as CSV. A project
 * the actor cannot open answers 404, as a missing one does. The file name comes from the id only.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.getSession();
  if (!session)
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  const projectId = parseProjectId((await params).id);
  if (projectId === null) return new Response(null, { status: 404 });
  return todoCsvResponse({
    userId: session.userId,
    url: new URL(request.url),
    projectId,
    filters: {},
    fileName: `todos-${projectId}.csv`,
  });
}
