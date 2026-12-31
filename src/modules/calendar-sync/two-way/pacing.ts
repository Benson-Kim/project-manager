/** How long one run of one connection may go on asking, so no slow calendar holds up the rest. */
export const RUN_LIMIT_MS = 60_000;
/** Writing gets at least this long, however long reading took, so every run gets further. */
export const WRITE_FLOOR_MS = 30_000;
/** Reading single events stops here, well before an access token can run out. */
export const READ_LIMIT_MS = 45 * 60_000;
export const WAIT_LIMIT_MS = 20_000;
export const RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
/** A longer wait than this ends the run; the next one comes after it. */
export const MAX_OBEYED_RETRY_AFTER_MS = 10_000;
const JITTER_MS = 500;

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** At least 0 and below 1. */
  jitter(): number;
};

export const systemClock: Clock = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  jitter: Math.random,
};

export type Pace = {
  /** Whether one more event may still be read by itself. */
  reading(): boolean;
  startWriting(): void;
  /** False once the run has had its time: no further change is started. */
  open(): boolean;
  /** Where in a list of this length to begin, so no item is always the last one reached. */
  offset(length: number): number;
  /** Waits before asking again, or answers false when the run should stop instead. */
  retry(attempt: number, retryAfterMs?: number): Promise<boolean>;
};

export function createPace(clock: Clock = systemClock): Pace {
  const start = clock.now();
  let deadline = start + RUN_LIMIT_MS;
  let waited = 0;
  return {
    reading: () => clock.now() < start + READ_LIMIT_MS,
    startWriting: () => {
      deadline = Math.max(deadline, clock.now() + WRITE_FLOOR_MS);
    },
    open: () => clock.now() < deadline,
    offset: (length) => Math.floor(clock.jitter() * length),
    async retry(attempt, retryAfterMs) {
      const backoff = RETRY_DELAYS_MS[attempt];
      if (backoff === undefined || (retryAfterMs ?? 0) > MAX_OBEYED_RETRY_AFTER_MS) return false;
      const delay = retryAfterMs ?? backoff + Math.round(clock.jitter() * JITTER_MS);
      if (waited + delay > WAIT_LIMIT_MS || clock.now() + delay >= deadline) return false;
      waited += delay;
      await clock.sleep(delay);
      return true;
    },
  };
}
