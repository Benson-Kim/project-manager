import type { Logger } from "./log";

/**
 * Notices a database engine that stopped while the app runs (client PC,
 * 2026-10-12: the service stopped at 04:59, the app kept running, and every
 * sign-in failed for hours). Each check is a cheap TCP probe; only when the
 * engine is gone does it look at the service, try to start it and wait for it.
 * Nobody hears about it unless they are using the app: closed to the tray, an
 * outage is handled and logged in silence, and help is offered when they return.
 */
export interface WatchdogDeps {
  reachable: () => Promise<boolean>;
  /** Joins startup/sign-in recovery and proves SQL login readiness. */
  ensureReady: () => Promise<boolean>;
  /** Someone is in one of the app's windows, so it may speak to them. */
  attended: () => boolean;
  /** Only after the user was told about the outage. */
  onRecovered: () => void;
  /** Offers help; resolves to whether the user was actually shown it. */
  onDown: () => Promise<boolean>;
  log: Logger;
  now?: () => number;
}

/** An engine that keeps failing and coming back must not bring its offer back every time. */
export const OFFER_INTERVAL_MS = 60 * 60_000;

/** A probe that never answers is silence, not a reason to hold every later check off. */
export const REACHABLE_GUARD_MS = 30_000;

function within(probe: () => Promise<boolean>, ms: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(false), ms);
    Promise.resolve()
      .then(probe)
      .then(
        (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
  });
}

export type CheckResult = "ok" | "recovered" | "down" | "busy";

export function createDbWatchdog(deps: WatchdogDeps): { check: () => Promise<CheckResult> } {
  const now = deps.now ?? Date.now;
  let running = false;
  let down = false;
  let offering = false;
  let told = false;
  let lastOffer = -Infinity;

  const recovered = (line: string): void => {
    if (down) deps.log.info(line);
    down = false;
    // Still being asked: the notice waits until the offer is answered.
    if (!told || offering) return;
    told = false;
    if (deps.attended()) deps.onRecovered();
  };

  const offerHelp = (): void => {
    if (told || offering || !deps.attended() || now() - lastOffer < OFFER_INTERVAL_MS) return;
    offering = true;
    void deps
      .onDown()
      .then(
        (shown) => {
          if (!shown) return;
          told = true;
          lastOffer = now();
        },
        (err) => deps.log.error("[db-watchdog] the offer to repair failed", err),
      )
      .finally(() => {
        offering = false;
      });
  };

  return {
    async check() {
      if (running) return "busy";
      running = true;
      try {
        if (await within(deps.reachable, REACHABLE_GUARD_MS)) {
          recovered("[db-watchdog] the database engine is back");
          return "ok";
        }
        down = true;
        if (await deps.ensureReady()) {
          recovered("[db-watchdog] the database engine is working again");
          return "recovered";
        }
        offerHelp();
        return "down";
      } catch (err) {
        deps.log.error("[db-watchdog] check failed", err);
        down = true;
        offerHelp();
        return "down";
      } finally {
        running = false;
      }
    },
  };
}
