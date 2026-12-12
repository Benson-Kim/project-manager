import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { execProc } from "@/lib/db";

/**
 * Private calendar subscription links (ADR-0086 §2.1) — stored procedures only. The token is 32
 * random bytes, base64url; the database keeps only its SHA-256, so a stolen backup opens nothing.
 */

/** 32 bytes as base64url, no padding. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const hashFeedToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const isFeedTokenShape = (token: string) => TOKEN_SHAPE.test(token);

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
): Promise<{ token: string; feed: CalendarFeed }> {
  const token = randomBytes(32).toString("base64url");
  const [row] = await execProc("usp_CalendarFeed_Create", {
    ActorUserId: actorUserId,
    TokenHash: hashFeedToken(token),
  });
  return { token, feed: feedRowSchema.parse(row) };
}

export async function revokeCalendarFeed(actorUserId: number): Promise<void> {
  await execProc("usp_CalendarFeed_Revoke", { ActorUserId: actorUserId });
}

/** Whose calendar a link's token opens: an active user's id, or null. */
export async function resolveCalendarFeed(token: string): Promise<number | null> {
  if (!isFeedTokenShape(token)) return null;
  const [row] = await execProc<{ UserId: number }>("usp_CalendarFeed_Resolve", {
    TokenHash: hashFeedToken(token),
  });
  return row?.UserId ?? null;
}
