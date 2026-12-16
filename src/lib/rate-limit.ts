/**
 * In-process 2-bucket sliding-window limits with O(1) bounded LRU eviction
 * (ADR-0031). The app runs as one process per deployment (one container, one
 * desktop install), so a process-local counter is exact. Limits are per minute,
 * read from the environment at each call so operators can tune without a rebuild.
 * Setting `0` turns a limit off in test/development, while production fails
 * closed unless `ALLOW_UNLIMITED_RATE_LIMITS=true` is explicitly set.
 */

export interface RateLimitVerdict {
  allowed: boolean;
  /** Seconds until a request can succeed; 0 when allowed. */
  retryAfterSeconds: number;
}

export const RATE_LIMITS = {
  /** Every Server Action (src/lib/action.ts). */
  actions: { env: "RATE_LIMIT_ACTIONS_PER_MINUTE", fallback: 240 },
  /** CSV, PDF, and print routes. */
  exports: { env: "RATE_LIMIT_EXPORTS_PER_MINUTE", fallback: 20 },
  /** Read-only API routes every page loads from (cross-link stickies, due alerts), kept apart from saves. */
  reads: { env: "RATE_LIMIT_READS_PER_MINUTE", fallback: 600 },
  /** Password change attempts per user (brute-force protection on currentPassword). */
  passwordChanges: { env: "RATE_LIMIT_PASSWORD_CHANGES_PER_MINUTE", fallback: 5 },
  /** iCloud sign-ins per user: each one has the server try an Apple ID and password at Apple. */
  calendarSignIns: { env: "RATE_LIMIT_CALENDAR_SIGN_INS_PER_MINUTE", fallback: 5 },
  /** Attachment uploads per user (/api/files POST). */
  uploads: { env: "RATE_LIMIT_UPLOADS_PER_MINUTE", fallback: 30 },
  /** Attachment downloads per user (/api/files/[id] GET). */
  downloads: { env: "RATE_LIMIT_DOWNLOADS_PER_MINUTE", fallback: 120 },
  /** Per-username login guard when client IP is unknown (TRUSTED_PROXY_COUNT=0). */
  auth: { env: "RATE_LIMIT_AUTH_PER_MINUTE", fallback: 5 },
} as const;

export type RateLimitKind = keyof typeof RATE_LIMITS;

const WINDOW_MS = 60_000;
export const MAX_TRACKED = 10_000;

interface SlidingEntry {
  prevStart: number;
  prevCount: number;
  currStart: number;
  currCount: number;
}

const windows = new Map<string, SlidingEntry>();

/** The configured limit of a kind: a whole number >= 0 (failing closed on 0 in production), else fallback. */
export function limitFor(kind: RateLimitKind): number {
  const { env, fallback } = RATE_LIMITS[kind];
  const raw = process.env[env];
  if (raw === undefined || raw.trim() === "") return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) return fallback;
  if (
    value === 0 &&
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_UNLIMITED_RATE_LIMITS !== "true"
  ) {
    return fallback;
  }
  return value;
}

/** Counts one request against `key` using a 2-bucket sliding minute and O(1) LRU eviction. */
export function takeSlot(key: string, limit: number, now = Date.now()): RateLimitVerdict {
  if (limit <= 0) return { allowed: true, retryAfterSeconds: 0 };
  const currStart = now - (now % WINDOW_MS);
  let entry = windows.get(key);

  if (entry) {
    // Refresh insertion order for O(1) LRU eviction.
    windows.delete(key);
    windows.set(key, entry);
    if (entry.currStart === currStart - WINDOW_MS) {
      entry.prevStart = entry.currStart;
      entry.prevCount = entry.currCount;
      entry.currStart = currStart;
      entry.currCount = 0;
    } else if (entry.currStart !== currStart) {
      entry.prevStart = currStart - WINDOW_MS;
      entry.prevCount = 0;
      entry.currStart = currStart;
      entry.currCount = 0;
    }
  } else {
    if (windows.size >= MAX_TRACKED) {
      const oldest = windows.keys().next().value;
      if (oldest !== undefined) windows.delete(oldest);
    }
    entry = {
      prevStart: currStart - WINDOW_MS,
      prevCount: 0,
      currStart,
      currCount: 0,
    };
    windows.set(key, entry);
  }

  const elapsed = Math.max(0, now - currStart);
  const weight = (WINDOW_MS - elapsed) / WINDOW_MS;
  const effective = entry.prevCount * weight + entry.currCount;

  if (effective + 1 <= limit + 1e-9) {
    entry.currCount += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  let retryMs: number;
  if (entry.currCount < limit && entry.prevCount > 0) {
    const neededElapsed = WINDOW_MS * (1 - (limit - entry.currCount - 1) / entry.prevCount);
    retryMs = Math.max(1000, neededElapsed - elapsed);
  } else {
    retryMs = Math.max(1000, currStart + WINDOW_MS - now);
  }

  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
  };
}

/** One request of `kind` by a user. */
export function takeUserSlot(
  kind: RateLimitKind,
  userId: number,
  now = Date.now(),
): RateLimitVerdict {
  return takeSlot(`${kind}:${userId}`, limitFor(kind), now);
}

/** Tests only. */
export function resetRateLimits(): void {
  windows.clear();
}

/** Tests only: inspect tracked bucket count to verify bounded LRU eviction. */
export function trackedWindowCount(): number {
  return windows.size;
}
