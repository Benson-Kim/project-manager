import { z } from "zod";
import { execProc } from "@/lib/db";
import { hashFeedToken, isFeedTokenShape, newFeedToken } from "../feed-token";

/**
 * A person's private calendar subscription link (ADR-0086 §2.1) — stored procedures only. This
 * table keeps the token's hash as hex text.
 */

const feedRowSchema = z
  .object({ CreatedAtUtc: z.date(), LastUsedAtUtc: z.date().nullable() })
  .transform((r) => ({
    createdAt: r.CreatedAtUtc.toISOString(),
    lastUsedAt: r.LastUsedAtUtc?.toISOString() ?? null,
  }));
export type CalendarFeed = z.output<typeof feedRowSchema>;

/** The signed-in person's live link, without its token, or null. */
export async function getCalendarFeed(actorUserId: number): Promise<CalendarFeed | null> {
  const [row] = await execProc("usp_CalendarFeed_Get", { ActorUserId: actorUserId });
  return row === undefined ? null : feedRowSchema.parse(row);
}

/** A new link for the signed-in person, replacing any old one. The token is returned only here. */
export async function createCalendarFeed(
  actorUserId: number,
  timeZone: string,
): Promise<{ token: string; feed: CalendarFeed }> {
  const { token, hash } = newFeedToken();
  const [row] = await execProc("usp_CalendarFeed_Create", {
    ActorUserId: actorUserId,
    TokenHash: hash.toString("hex"),
    TimeZone: timeZone,
  });
  return { token, feed: feedRowSchema.parse(row) };
}

export async function revokeCalendarFeed(actorUserId: number): Promise<void> {
  await execProc("usp_CalendarFeed_Revoke", { ActorUserId: actorUserId });
}

/** Whose calendar a link's token opens, and whose clock its times mean; null for no active link. */
export async function resolveCalendarFeed(
  token: string,
): Promise<{ userId: number; timeZone: string | null } | null> {
  if (!isFeedTokenShape(token)) return null;
  const [row] = await execProc<{ UserId: number; TimeZone: string | null }>(
    "usp_CalendarFeed_Resolve",
    {
      TokenHash: hashFeedToken(token).toString("hex"),
    },
  );
  return row ? { userId: row.UserId, timeZone: row.TimeZone } : null;
}
