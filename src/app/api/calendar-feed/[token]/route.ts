import { getEnv } from "@/lib/env";
import { emptyReply, retryAfter } from "@/lib/http-replies";
import { safeErrorMeta } from "@/lib/log";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { isRowUnavailable } from "@/lib/row-access";
import {
  CALENDAR_CONTENT_TYPE,
  projectCalendarFile,
} from "@/modules/project-calendar/calendar-file";
import { resolveCalendarFeedToken } from "@/modules/project-calendar/feed-token";

const NO_STORE = "private, no-store";

/**
 * GET /api/calendar-feed/<token> — a project calendar for a calendar app that subscribes.
 * Token only, no session: the link's secret is hashed and resolved by
 * usp_CalendarFeedToken_Resolve, which checks on every read that the link is live, its owner
 * active and still able to read the project. The feed is read as that owner with SharedOnly,
 * so no Internal item and no absence ever leaves. A malformed, unknown, revoked or orphaned
 * link gets the same 404 with the same body; the token and its hash are never logged. A failing
 * database answers 503, the same for every link, so a calendar app tries again later.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FEED_READS_PER_MINUTE = 60;

const NOT_FOUND_BODY = "Not found";

function notFound(): Response {
  return new Response(NOT_FOUND_BODY, {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": NO_STORE },
  });
}

function clientKey(request: Request): string {
  try {
    const { ip } = resolveTrustedIp(request.headers, getEnv().TRUSTED_PROXY_COUNT);
    return `calendar-feed:${ip}`;
  } catch {
    return "calendar-feed:unknown";
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return withRequestContext(request, async () => {
    const slot = takeSlot(clientKey(request), FEED_READS_PER_MINUTE);
    if (!slot.allowed) {
      logRefusal("calendar-feed", "rate-limited");
      return emptyReply(429, { ...retryAfter(slot), "Cache-Control": NO_STORE });
    }

    const { token } = await params;
    try {
      const owner = await resolveCalendarFeedToken(token);
      if (!owner) {
        logRefusal("calendar-feed", "not-found");
        return notFound();
      }
      enrichRequestContext({ userId: owner.userId });
      const body = await projectCalendarFile({
        projectId: owner.projectId,
        actorUserId: owner.userId,
        sharedOnly: true,
        now: new Date(),
      });
      return new Response(body, {
        headers: {
          "Content-Type": CALENDAR_CONTENT_TYPE,
          "Content-Disposition": `inline; filename="project-${owner.projectId}.ics"`,
          "Cache-Control": NO_STORE,
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    } catch (err) {
      if (isRowUnavailable(err)) return notFound();
      console.error("[calendar-feed] failed:", safeErrorMeta(err));
      return emptyReply(503, {
        ...retryAfter({ retryAfterSeconds: 60 }),
        "Cache-Control": NO_STORE,
      });
    }
  });
}
