import { auth } from "@/lib/auth/provider";
import { failedDownload, refuseDownload } from "@/lib/download-refusal";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { viewerToday } from "@/lib/viewer-day";
import { todoIcsResponse } from "@/modules/calendar-sync/ics-response";
import { filteredProjectId, parseProjectFilter } from "@/modules/projects/project-options";
import { listProjectOptions } from "@/modules/projects/repository/projects";

/** GET /todo/export/ics: one to-do (`?id=`) or the calendar's month, as an iCalendar file. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) return refuseDownload(request, 401);
      enrichRequestContext({ userId: session.userId });
      const url = new URL(request.url);
      const project = url.searchParams.get("project") ?? undefined;
      const [options, today] = await Promise.all([
        listProjectOptions(session.userId),
        viewerToday(),
      ]);
      const projectFilter = parseProjectFilter(project, options);
      return await todoIcsResponse({
        userId: session.userId,
        request,
        today,
        projectId: filteredProjectId(projectFilter),
        withoutProject: projectFilter.kind === "none",
        fileStem: "todos",
      });
    } catch (err) {
      return failedDownload(request, "todo-ics", err);
    }
  });
}
