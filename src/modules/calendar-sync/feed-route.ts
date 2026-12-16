import { getEnv } from "@/lib/env";
import { emptyReply, fileReply, NO_STORE, retryAfter } from "@/lib/http-replies";
import { isValidTimeZone, resolveTimeZone } from "@/lib/local-time";
import { safeErrorMeta } from "@/lib/log";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { isRowUnavailable } from "@/lib/row-access";
import { ICS_CONTENT_TYPE } from "./ics";

const FEED_READS_PER_MINUTE = 60;
const AREA = "calendar-feed";

/** The zone a link's times mean; a link from before zones were kept reads in the server's. */
export function feedTimeZone(saved: string | null): string {
  return saved && isValidTimeZone(saved)
    ? saved
    : resolveTimeZone({ override: process.env.ORGANISATION_TIME_ZONE });
}

function clientKey(request: Request): string {
  try {
    const { ip } = resolveTrustedIp(request.headers, getEnv().TRUSTED_PROXY_COUNT);
    return `${AREA}:${ip}`;
  } catch {
    return `${AREA}:unknown`;
  }
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/**
 * Answers a calendar app that reads a link, which is the only key it has. Reads are limited per
 * address before the link is looked up, so guessing is slowed and a leaked link uses up nobody's
 * own allowance. Every link that does not work, for whatever reason, gets the same 404; a failing
 * database answers 503, so the calendar app tries again later. The link is never logged.
 */
export async function answerFeed(
  request: Request,
  read: () => Promise<{ body: string; fileName: string } | null>,
): Promise<Response> {
  const slot = takeSlot(clientKey(request), FEED_READS_PER_MINUTE);
  if (!slot.allowed) {
    logRefusal(AREA, "rate-limited");
    return emptyReply(429, retryAfter(slot));
  }
  try {
    const file = await read();
    if (!file) {
      logRefusal(AREA, "not-found");
      return notFound();
    }
    const reply = fileReply(file.body, {
      contentType: ICS_CONTENT_TYPE,
      disposition: `inline; filename="${file.fileName}"`,
    });
    reply.headers.set("Referrer-Policy", "no-referrer");
    return reply;
  } catch (err) {
    if (isRowUnavailable(err)) return notFound();
    console.error("[calendar-feed] failed:", safeErrorMeta(err));
    return emptyReply(503, retryAfter({ retryAfterSeconds: 60 }));
  }
}
