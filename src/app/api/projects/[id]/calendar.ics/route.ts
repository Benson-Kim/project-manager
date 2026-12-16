import { parseProjectId } from "@/app/(app)/projects/[id]/project-id";
import { auth } from "@/lib/auth/provider";
import { isDatabaseOutage } from "@/lib/errors";
import { emptyReply, retryAfter } from "@/lib/http-replies";
import { safeErrorMeta } from "@/lib/log";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { isRowUnavailable } from "@/lib/row-access";
import { ICS_CONTENT_TYPE } from "@/modules/calendar-sync/ics";
import { personTimeZone } from "@/modules/calendar-sync/two-way/person-time-zone";
import { projectCalendarFile } from "@/modules/project-calendar/calendar-file";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";

const NO_STORE = "private, no-store";

/**
 * GET /api/projects/<id>/calendar.ics — the project calendar as a file to import, for the
 * signed-in user. Needs read access to the project; every section's own read permission and
 * visibility apply in the proc. A project the user cannot open answers 404, as a missing one does.
 */
export const dynamic = "force-dynamic";

function status(code: number, extra: Record<string, string> = {}): Response {
  return emptyReply(code, { ...extra, "Cache-Control": NO_STORE });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) {
        logRefusal("calendar-file", "unauthenticated");
        return status(401);
      }
      enrichRequestContext({ userId: session.userId });
      const slot = takeUserSlot("exports", session.userId);
      if (!slot.allowed) {
        logRefusal("calendar-file", "rate-limited");
        return status(429, retryAfter(slot));
      }
      const { id } = await params;
      const projectId = parseProjectId(id);
      if (projectId === null) return status(404);

      const allows = await getProjectPermissions(projectId, session.userId);
      if (!allows("projects:read")) return status(404);
      const body = await projectCalendarFile({
        projectId,
        actorUserId: session.userId,
        sharedOnly: false,
        timeZone: await personTimeZone(),
        now: new Date(),
      });
      return new Response(body, {
        headers: {
          "Content-Type": ICS_CONTENT_TYPE,
          "Content-Disposition": `attachment; filename="project-${projectId}.ics"`,
          "Cache-Control": NO_STORE,
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (err) {
      if (isRowUnavailable(err)) return status(404);
      console.error("[calendar-file] failed:", safeErrorMeta(err));
      if (isDatabaseOutage(err)) return status(503);
      return status(500);
    }
  });
}
