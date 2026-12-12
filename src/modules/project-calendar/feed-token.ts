import { createHash, randomBytes } from "node:crypto";
import { resolveFeedTokenHash } from "./repository/project-calendar";
import type { FeedTokenOwner } from "./schemas/project-calendar";

/**
 * A calendar link's secret: 32 random bytes, base64url, shown to its owner once. Only its
 * SHA-256 hash is stored or sent to SQL, so a copy of the database never holds a working link.
 */
const TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function hashCalendarFeedToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function newCalendarFeedToken(): { token: string; hash: Buffer } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, hash: hashCalendarFeedToken(token) };
}

/** Anything not shaped like a link the app made is refused before the database is asked. */
export function isCalendarFeedTokenShape(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}

/** The owner a link reads as, or null for a malformed, unknown, revoked or orphaned link. */
export async function resolveCalendarFeedToken(token: string): Promise<FeedTokenOwner | null> {
  if (!isCalendarFeedTokenShape(token)) return null;
  return resolveFeedTokenHash(hashCalendarFeedToken(token));
}
