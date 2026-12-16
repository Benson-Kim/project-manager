import { isAppError, isDatabaseOutage } from "./errors";
import { safeErrorMeta } from "./log";

/**
 * Fallback helper for genuinely optional server reads (view/user preferences, auxiliary pickers).
 * Database outages and timeouts always rethrow so error boundaries/handlers surface 500/503 instead
 * of silently rendering empty UI or factory settings; non-outage failures emit a structured warning.
 */
export async function withNonOutageFallback<T>(
  promise: Promise<T>,
  scope: string,
  fallback: T,
): Promise<T> {
  try {
    return await promise;
  } catch (err) {
    if (isDatabaseOutage(err)) throw err;
    const meta = safeErrorMeta(err);
    console.warn("[fallback]", {
      scope,
      reason: meta.message,
      ...(meta.code ? { code: meta.code } : {}),
      ...(isAppError(err) ? { appCode: err.code } : {}),
    });
    return fallback;
  }
}
