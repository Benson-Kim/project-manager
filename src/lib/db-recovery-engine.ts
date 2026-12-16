export type ServiceState =
  "running" | "stopped" | "starting" | "stopping" | "paused" | "missing" | "unknown";

export interface RecoveryLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

export interface RecoveryDeps {
  reachable(): Promise<boolean>;
  serviceState(): Promise<ServiceState>;
  startService(): Promise<boolean>;
  /** Proves that the configured SQL login works, not just that a port is open. */
  waitForSql(): Promise<void>;
  /** Proves that the engine completed a request, not just that it accepted a login. */
  serves(): Promise<boolean>;
  /** Offers an in-app repair and waits for Windows approval and completion. */
  repairService(): Promise<boolean>;
  log: RecoveryLogger;
}

export interface DatabaseRecovery {
  ensureReady(): Promise<boolean>;
  repair(): Promise<boolean>;
}

/**
 * An engine that answers its port and accepts a login while serving no requests is
 * neither ready nor down, and a check that stops at the login calls it ready.
 */
type Outcome = "ready" | "unusable" | "down";

/** Shared by launch, resume, the watchdog and sign-in. Never repeats an app mutation. */
export function createDatabaseRecovery(deps: RecoveryDeps): DatabaseRecovery {
  let checking: Promise<boolean> | undefined;
  let repairing: Promise<boolean> | undefined;
  let toldUnusable = false;
  let toldUnavailable = "";
  let toldFailure = "";

  const classify = async (): Promise<Outcome> => {
    try {
      if (await deps.reachable()) {
        toldUnavailable = "";
      } else {
        let state = await deps.serviceState();
        const unavailable = `[database] connection unavailable (service ${state})`;
        if (unavailable !== toldUnavailable) {
          toldUnavailable = unavailable;
          deps.log.warn(unavailable);
        }
        const stopDeadline = Date.now() + 30_000;
        while (state === "stopping" && Date.now() < stopDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          state = await deps.serviceState();
        }
        if (state === "missing" || state === "paused") return "down";
        if (state === "stopping") return "down";
        if (state === "stopped") {
          // Windows may start the service between the query and this command.
          // A failed command still gets a readiness check before offering repair.
          if (!(await deps.startService())) {
            const afterStart = await deps.serviceState();
            if (afterStart === "stopped" || afterStart === "missing" || afterStart === "paused") {
              return "down";
            }
          }
        }
      }
      // A running or starting service can take time to accept a SQL login.
      await deps.waitForSql();
      const outcome = (await deps.serves()) ? "ready" : "unusable";
      toldFailure = "";
      return outcome;
    } catch (err) {
      const failure = err instanceof Error ? err.message : String(err);
      if (failure !== toldFailure) {
        toldFailure = failure;
        deps.log.error("[database] automatic recovery failed", err);
      }
      return "down";
    }
  };

  const check = (): Promise<boolean> => {
    if (checking) return checking;
    checking = (async () => {
      const outcome = await classify();
      if (outcome !== "unusable") {
        toldUnusable = false;
      } else if (!toldUnusable) {
        toldUnusable = true;
        deps.log.warn(
          "[database] the database is answering but not working: it is listening and it accepted " +
            "a sign-in, but a test request never came back. The PC may be low on memory.",
        );
      }
      return outcome === "ready";
    })().finally(() => {
      checking = undefined;
    });
    return checking;
  };

  return {
    ensureReady: () => repairing ?? check(),
    repair() {
      if (repairing) return repairing;
      repairing = (async () => {
        try {
          if (await check()) return true;
          if (!(await deps.repairService())) return false;
          return await check();
        } catch (err) {
          deps.log.error("[database] connection repair failed", err);
          return false;
        }
      })().finally(() => {
        repairing = undefined;
      });
      return repairing;
    },
  };
}
