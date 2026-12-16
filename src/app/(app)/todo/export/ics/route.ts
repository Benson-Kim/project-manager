import { auth } from "@/lib/auth/provider";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { viewerToday } from "@/lib/viewer-day";
import { todoIcsResponse } from "@/modules/calendar-sync/ics-response";
import { filteredProjectId, parseProjectFilter } from "@/modules/projects/project-options";
import { listProjectOptions } from "@/modules/projects/repository/projects";

/** GET /todo/export/ics: one to-do (`?id=`) or the calendar's month, as an iCalendar file. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await auth.getSession();
    if (!session) return refuseDownload(request, 401);
    const url = new URL(request.url);
    const project = url.searchParams.get("project") ?? undefined;
    const projectFilter = parseProjectFilter(project, await listProjectOptions(session.userId));
    return await todoIcsResponse({
      userId: session.userId,
      request,
      today: await viewerToday(),
      projectId: filteredProjectId(projectFilter),
      withoutProject: projectFilter.kind === "none",
      fileStem: "todos",
    });
  } catch (err) {
    return failedDownload(request, "todo-ics", err);
  }
}
