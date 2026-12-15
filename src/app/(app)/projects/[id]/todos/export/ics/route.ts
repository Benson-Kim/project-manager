import { auth } from "@/lib/auth/provider";
import { refuseDownload } from "@/lib/download-refusal";
import { viewerToday } from "@/lib/viewer-day";
import { todoIcsResponse } from "@/modules/calendar-sync/ics-response";
import { parseProjectId } from "../../../project-id";

/** GET /projects/<id>/todos/export/ics: one of the project's to-dos, or its calendar month, as .ics. */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.getSession();
  if (!session) return refuseDownload(request, 401);
  const projectId = parseProjectId((await params).id);
  if (projectId === null) return refuseDownload(request, 404);
  return todoIcsResponse({
    userId: session.userId,
    request,
    today: await viewerToday(),
    projectId,
    fileStem: `todos-${projectId}`,
  });
}
