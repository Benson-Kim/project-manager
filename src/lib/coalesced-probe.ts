/**
 * Coalesces concurrent probe calls onto one in-flight execution and caches the
 * settled outcome briefly so bursts against unauthenticated health endpoints
 * cannot saturate the SQL connection pool.
 */
export interface CoalescedProbe<T> {
  run(fn: () => Promise<T>): Promise<T>;
  clear(): void;
}

type CachedEntry<T> =
  { ok: true; value: T; expiresAt: number } | { ok: false; error: unknown; expiresAt: number };

export function createCoalescedProbe<T>({
  ttlMs = 1_500,
  now = () => Date.now(),
}: { ttlMs?: number; now?: () => number } = {}): CoalescedProbe<T> {
  let inflight: Promise<T> | undefined;
  let cached: CachedEntry<T> | undefined;

  return {
    run(fn: () => Promise<T>): Promise<T> {
      const t = now();
      if (cached && cached.expiresAt > t) {
        return cached.ok ? Promise.resolve(cached.value) : Promise.reject(cached.error);
      }
      if (!inflight) {
        inflight = fn()
          .then((value) => {
            cached = { ok: true, value, expiresAt: now() + ttlMs };
            return value;
          })
          .catch((error: unknown) => {
            cached = { ok: false, error, expiresAt: now() + ttlMs };
            throw error;
          })
          .finally(() => {
            inflight = undefined;
          });
      }
      return inflight;
    },
    clear() {
      inflight = undefined;
      cached = undefined;
    },
  };
}
