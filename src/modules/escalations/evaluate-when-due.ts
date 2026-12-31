import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { safeErrorMeta } from "@/lib/log";
import { evaluateEscalations } from "./repository/escalations";

/**
 * Runs the escalation evaluation where due alerts are checked today (the push dispatch and the
 * open app's alert poll), at most once per interval per server process and never twice at once.
 * The run is idempotent, so a second process running it too raises nothing new. A failure is
 * logged and never breaks the caller's own work.
 */
export const ESCALATION_INTERVAL_MS = 15 * 60_000;

let lastStartedAt = Number.NEGATIVE_INFINITY;
let running: Promise<void> | null = null;

export function evaluateEscalationsWhenDue(now: number = Date.now()): Promise<void> {
  if (running) return running;
  if (now - lastStartedAt < ESCALATION_INTERVAL_MS) return Promise.resolve();
  const task = (async () => {
    if (await refuseIfReadOnly()) return;
    lastStartedAt = now;
    try {
      await evaluateEscalations();
    } catch (err) {
      console.error("[escalations] evaluate failed:", safeErrorMeta(err));
    }
  })().finally(() => {
    running = null;
  });
  running = task;
  return task;
}

/** Tests only. */
export function resetEscalationSchedule(): void {
  lastStartedAt = Number.NEGATIVE_INFINITY;
  running = null;
}
