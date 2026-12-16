import { emptyReply, retryAfter } from "@/lib/http-replies";
import { jsonRouteError } from "@/lib/http/route-error";
import { takeUserSlot } from "@/lib/rate-limit";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { messages } from "@/lib/messages";
import { publicOrigin } from "@/modules/calendar-sync/feed-origin";
import { icsCalendar } from "@/modules/calendar-sync/ics";
import { icsResponse } from "@/modules/calendar-sync/ics-response";
import { loadTodoEvents } from "@/modules/calendar-sync/load-todo-events";
import { resolveCalendarFeed } from "@/modules/calendar-sync/repository/calendar-feed";
import { feedWindow } from "@/modules/calendar-sync/todo-events";

/**
 * GET /calendar/feed/<token>.ics (ADR-0086 §2.1): a person's private subscription link, fetched by
 * Google, Outlook or Apple Calendar with no session. The token is the credential; the proxy leaves
 * this path public. Answers the to-dos the link's owner created or is assigned to, from two weeks back to 90 days
 * ahead. A wrong, revoked or deactivated link answers 404, the same as no link. Only the server
 * edition answers: the desktop cannot be reached from outside the PC.
 */
export const dynamic = "force-dynamic";

const REFRESH_MINUTES = 60;
const notFound = () => emptyReply(404);

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return withRequestContext(request, async () => {
    try {
      const origin = publicOrigin();
      if (origin === null) return notFound();
      const raw = (await params).token;
      if (!raw.endsWith(".ics")) return notFound();
      const userId = await resolveCalendarFeed(raw.slice(0, -4));
      if (userId === null) return notFound();
      enrichRequestContext({ userId });
      const slot = takeUserSlot("exports", userId);
      if (!slot.allowed) return emptyReply(429, retryAfter(slot));
      // No viewer here: the server's own day decides the window.
      const today = new Date().toISOString().slice(0, 10);
      const events = await loadTodoEvents({
        actorUserId: userId,
        projectId: null,
        onlyMine: true,
        window: feedWindow(today),
        today,
        origin,
      });
      return icsResponse(
        icsCalendar({
          name: messages.calendarSync.calendarName,
          events,
          now: new Date(),
          refreshMinutes: REFRESH_MINUTES,
        }),
        "modulus-todos.ics",
        false,
      );
    } catch (err) {
      return jsonRouteError("calendar.feed", err);
    }
  });
}
