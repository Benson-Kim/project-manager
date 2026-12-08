import { randomBytes } from "node:crypto";

/**
 * Single-use, short-lived in-process handoff token issued only after
 * changePasswordAction verifies currentPassword and rotates the password.
 * Lets the immediate post-change re-sign-in bypass the external IP fixed-window
 * login rate limit without weakening credential verification.
 */
const TTL_MS = 30_000;
const MAX_ENTRIES = 1_000;

interface Entry {
  userId: number;
  username: string;
  expiresAt: number;
}

const pending = new Map<string, Entry>();

function prune(now: number): void {
  for (const [key, entry] of pending) {
    if (entry.expiresAt <= now) pending.delete(key);
  }
  while (pending.size >= MAX_ENTRIES) {
    const oldest = pending.keys().next().value;
    if (oldest === undefined) break;
    pending.delete(oldest);
  }
}

export function issueReauthHandoff(userId: number, username: string, now = Date.now()): string {
  prune(now);
  const token = randomBytes(32).toString("hex");
  pending.set(token, { userId, username: username.toLowerCase(), expiresAt: now + TTL_MS });
  return token;
}

export function consumeReauthHandoff(
  token: unknown,
  username: string,
  now = Date.now(),
): number | null {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  const entry = pending.get(token);
  if (!entry) return null;
  pending.delete(token);
  if (entry.expiresAt <= now) return null;
  if (entry.username !== username.trim().toLowerCase()) return null;
  return entry.userId;
}

export function resetReauthHandoffs(): void {
  pending.clear();
}
