import { auth } from "@/lib/auth/provider";
import { viewerToday } from "@/lib/viewer-day";
import { todoIcsResponse } from "@/modules/calendar-sync/ics-response";
import { parseProjectId } from "../../../project-id";

/** GET /projects/<id>/todos/export/ics: one of the project's to-dos, or its calendar month, as .ics. */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.getSession();
  if (!session)
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  const projectId = parseProjectId((await params).id);
  if (projectId === null) return new Response(null, { status: 404 });
  return todoIcsResponse({
    userId: session.userId,
    url: new URL(request.url),
    today: await viewerToday(),
    projectId,
    fileStem: `todos-${projectId}`,
  });
}
