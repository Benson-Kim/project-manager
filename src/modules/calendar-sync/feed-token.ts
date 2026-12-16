import { createHash, randomBytes } from "node:crypto";

/**
 * The secret in a calendar link, a person's own or a project's: 32 random bytes, base64url, shown
 * to its maker once. Only its SHA-256 hash is stored or sent to SQL, so a copy of the database
 * never holds a working link.
 */
const TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const hashFeedToken = (token: string): Buffer =>
  createHash("sha256").update(token, "utf8").digest();

export function newFeedToken(): { token: string; hash: Buffer } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, hash: hashFeedToken(token) };
}

/** Anything not shaped like a link the app made is refused before the database is asked. */
export const isFeedTokenShape = (token: string): boolean => TOKEN_SHAPE.test(token);
