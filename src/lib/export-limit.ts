/**
 * In-process export concurrency semaphore protecting CPU, memory, and the DB
 * connection pool from concurrent multi-query CSV/PDF export bursts.
 */
export const MAX_CONCURRENT_EXPORTS = 4;
export const MAX_CONCURRENT_EXPORTS_PER_USER = 2;
export const EXPORT_CONCURRENCY_RETRY_SECONDS = 5;

let activeTotal = 0;
const activeByUser = new Map<number, number>();

export type ExportLease =
  | { acquired: true; release: () => void }
  | { acquired: false; retryAfterSeconds: number };

export function acquireExportSlot(userId: number): ExportLease {
  const userActive = activeByUser.get(userId) ?? 0;
  if (activeTotal >= MAX_CONCURRENT_EXPORTS || userActive >= MAX_CONCURRENT_EXPORTS_PER_USER) {
    return { acquired: false, retryAfterSeconds: EXPORT_CONCURRENCY_RETRY_SECONDS };
  }
  activeTotal += 1;
  activeByUser.set(userId, userActive + 1);
  let released = false;
  return {
    acquired: true,
    release: () => {
      if (released) return;
      released = true;
      activeTotal = Math.max(0, activeTotal - 1);
      const curr = activeByUser.get(userId) ?? 0;
      if (curr <= 1) activeByUser.delete(userId);
      else activeByUser.set(userId, curr - 1);
    },
  };
}

/** Tests only. */
export function resetExportSlots(): void {
  activeTotal = 0;
  activeByUser.clear();
}
