import { hashFeedToken, isFeedTokenShape } from "@/modules/calendar-sync/feed-token";
import { resolveFeedTokenHash } from "./repository/project-calendar";
import type { FeedTokenOwner } from "./schemas/project-calendar";

/** The owner a link reads as, or null for a malformed, unknown, revoked or orphaned link. */
export async function resolveCalendarFeedToken(token: string): Promise<FeedTokenOwner | null> {
  if (!isFeedTokenShape(token)) return null;
  return resolveFeedTokenHash(hashFeedToken(token));
}
