import { redactSecrets, singleLine } from "./log";
import { getRequestContext } from "./request-context";

export const SLOW_QUERY_THRESHOLD_MS = 500;
export const SLOW_ACTION_THRESHOLD_MS = 1000;

export type TelemetryLevel = "info" | "warn" | "error";

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return singleLine(redactSecrets(value), 300);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(sanitizeValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[singleLine(k, 64)] = sanitizeValue(v);
    }
    return out;
  }
  return singleLine(String(value), 200);
}

/**
 * Emit a single-line structured JSON telemetry event carrying request correlation metadata
 * when active and sanitizing all string fields against log injection and secret leakage.
 */
export function logTelemetry(
  level: TelemetryLevel,
  event: string,
  fields?: Record<string, unknown>,
): void {
  const ctx = getRequestContext();
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    event: singleLine(event, 120),
    ...(ctx?.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx?.userId !== undefined ? { userId: ctx.userId } : {}),
    ...(fields ? (sanitizeValue(fields) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}
