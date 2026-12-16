import { dayInZone } from "@/lib/local-time";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { messages } from "@/lib/messages";
import { publicOrigin } from "@/modules/calendar-sync/feed-origin";
import { answerFeed, feedTimeZone } from "@/modules/calendar-sync/feed-route";
import { icsCalendar } from "@/modules/calendar-sync/ics";
import { loadTodoEvents } from "@/modules/calendar-sync/load-todo-events";
import { resolveCalendarFeed } from "@/modules/calendar-sync/repository/calendar-feed";
import { feedWindow } from "@/modules/calendar-sync/todo-events";

/**
 * GET /calendar/feed/<token>.ics (ADR-0086 §2.1): a person's private subscription link, fetched by
 * Google, Outlook or Apple Calendar with no session. The token is the credential; the proxy leaves
 * this path public. Answers the to-dos the link's owner created or is assigned to, from two weeks
 * back to 90 days ahead. A wrong, revoked or deactivated link answers 404, the same as no link.
 * Only the server edition answers: the desktop cannot be reached from outside the PC.
 */
export const dynamic = "force-dynamic";

const REFRESH_MINUTES = 60;

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return withRequestContext(request, () =>
    answerFeed(request, async () => {
      const origin = publicOrigin();
      if (origin === null || !token.endsWith(".ics")) return null;
      const owner = await resolveCalendarFeed(token.slice(0, -4));
      if (owner === null) return null;
      enrichRequestContext({ userId: owner.userId });
      const now = new Date();
      const timeZone = feedTimeZone(owner.timeZone);
      const today = dayInZone(timeZone, now);
      const events = await loadTodoEvents({
        actorUserId: owner.userId,
        projectId: null,
        onlyMine: true,
        window: feedWindow(today),
        today,
        origin,
      });
      const body = icsCalendar({
        name: messages.calendarSync.calendarName,
        product: "To-dos",
        events,
        timeZone,
        now,
        refreshMinutes: REFRESH_MINUTES,
      });
      return { body, fileName: "modulus-todos.ics" };
    }),
  );
}
