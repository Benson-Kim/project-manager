import { safeErrorMeta } from "./lib/log";
import { setRequestHeaderReader } from "./lib/request-context";
import { logTelemetry } from "./lib/telemetry";

const REGISTERED_KEY = Symbol.for("modulus.instrumentation.registered");
const SHUTDOWN_TIMEOUT_MS = 2_000;

/**
 * Next.js server startup hook (ARCH-07): attaches one-time graceful DB pool
 * shutdown handlers, structured unhandled-rejection / exception telemetry, and
 * Next request header correlation on the Node.js server runtime.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as Record<symbol, boolean | undefined>;
  if (g[REGISTERED_KEY]) return;
  g[REGISTERED_KEY] = true;

  const [{ closePool }, { headers }] = await Promise.all([
    import("@/lib/db"),
    import("next/headers"),
    import("@/modules/calendar-sync/own-calendars"),
  ]);

  setRequestHeaderReader(async () => {
    try {
      return await headers();
    } catch {
      return null;
    }
  });

  process.on("unhandledRejection", (reason) => {
    logTelemetry("error", "process.unhandled_rejection", { ...safeErrorMeta(reason) });
  });

  process.on("uncaughtExceptionMonitor", (err, origin) => {
    logTelemetry("error", "process.uncaught_exception", {
      origin,
      ...safeErrorMeta(err),
    });
  });

  const closePoolGracefully = (signal: string) => {
    logTelemetry("info", "process.shutdown", { signal });
    const closing = closePool().catch((err) => {
      logTelemetry("error", "process.shutdown_pool_error", { ...safeErrorMeta(err) });
    });
    if (process.env.NEXT_MANUAL_SIG_HANDLE === "1") {
      const failSafe = setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS);
      failSafe.unref?.();
      void closing.finally(() => {
        clearTimeout(failSafe);
        process.exit(0);
      });
    }
  };

  process.once("SIGTERM", () => {
    closePoolGracefully("SIGTERM");
  });
  process.once("SIGINT", () => {
    closePoolGracefully("SIGINT");
  });
}
