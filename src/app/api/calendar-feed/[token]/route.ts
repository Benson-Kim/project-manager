import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { answerFeed, feedTimeZone } from "@/modules/calendar-sync/feed-route";
import { projectCalendarFile } from "@/modules/project-calendar/calendar-file";
import { resolveCalendarFeedToken } from "@/modules/project-calendar/feed-token";

/**
 * GET /api/calendar-feed/<token> — a project calendar for a calendar app that subscribes.
 * Token only, no session: the link's secret is hashed and resolved by
 * usp_ProjectCalendarFeed_Resolve, which checks on every read that the link is live, its owner
 * active and still able to read the project. The feed is read as that owner with SharedOnly,
 * so no Internal item and no absence ever leaves.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return withRequestContext(request, () =>
    answerFeed(request, async () => {
      const owner = await resolveCalendarFeedToken(token);
      if (!owner) return null;
      enrichRequestContext({ userId: owner.userId });
      const body = await projectCalendarFile({
        projectId: owner.projectId,
        actorUserId: owner.userId,
        sharedOnly: true,
        timeZone: feedTimeZone(owner.timeZone),
        now: new Date(),
      });
      return { body, fileName: `project-${owner.projectId}.ics` };
    }),
  );
}
