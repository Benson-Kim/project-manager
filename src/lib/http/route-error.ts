import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  AppError,
  isDatabaseTimeout,
  isDatabaseUnavailable,
  type AppErrorCode,
} from "@/lib/errors";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const STATUS_BY_CODE: Partial<Record<AppErrorCode, number>> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  FORBIDDEN_ROW: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
  DUPLICATE: 409,
  RATE_LIMITED: 429,
  LICENCE_INACTIVE: 403,
  QUOTA_EXCEEDED: 413,
  LIMIT_REACHED: 409,
};

/**
 * Shared JSON error responder for Route Handlers (API, exports, PDFs, feeds).
 * Always emits `Cache-Control: no-store`, returns 503 on database outages/timeouts,
 * and never leaks raw internal errors to callers.
 */
export function jsonRouteError(routeTag: string, error: unknown): NextResponse {
  if (isDatabaseUnavailable(error) || isDatabaseTimeout(error)) {
    const message = isDatabaseUnavailable(error)
      ? messages.errors.databaseUnavailable
      : messages.errors.databaseTimeout;
    return NextResponse.json(
      { ok: false, error: { code: "INTERNAL", message } },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof AppError) {
    const status = STATUS_BY_CODE[error.code] ?? 500;
    const clientCode: AppErrorCode = error.code === "FORBIDDEN_ROW" ? "FORBIDDEN" : error.code;
    const message =
      clientCode === "INTERNAL"
        ? messages.errors.INTERNAL
        : clientCode === "LICENCE_INACTIVE"
          ? error.message
          : (messages.errors[clientCode] ?? messages.errors.INTERNAL);
    return NextResponse.json(
      { ok: false, error: { code: clientCode, message } },
      { status, headers: NO_STORE_HEADERS },
    );
  }
  const meta = safeErrorMeta(error);
  console.error(`[${routeTag}] failed:`, {
    reference: randomBytes(4).toString("hex"),
    reason: meta.message,
    ...(meta.code ? { code: meta.code } : {}),
  });
  return NextResponse.json(
    { ok: false, error: { code: "INTERNAL", message: messages.errors.INTERNAL } },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}
