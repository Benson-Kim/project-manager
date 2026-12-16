import type { Session } from "@/lib/auth/types";
import { isDatabaseTimeout, isDatabaseUnavailable, type AppErrorCode } from "@/lib/errors";
import { isSameOrigin, json } from "@/lib/files/http";
import { retryAfter } from "@/lib/http-replies";
import { errorMessage, licenceMessages } from "@/lib/licence/messages";
import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { getFileSession } from "./session";

/**
 * The only way to write a Route Handler under /api/files (ADR-0026 §3). Those
 * routes are outside the proxy matcher (bodies stream), so this applies the
 * proxy's gate to every one of them, before the handler runs:
 *  - same-origin (Sec-Fetch-Site, then Origin) for anything but GET and HEAD;
 *  - a session, refusing one that must still change its password;
 *  - per-user upload/download rate limit (429 + Retry-After);
 *  - a licence that allows changes, for anything but GET and HEAD.
 * The handler then checks the owner's access. src/tests/file-routes.test.ts
 * fails any route file under src/app/api/files whose method handlers are not
 * built with fileRoute. Server only.
 */
export type FileHandler<Context> = (
  request: Request,
  session: Session,
  context: Context,
) => Promise<Response>;

const refuse = (status: number, code: AppErrorCode, extraHeaders?: Record<string, string>) => {
  const res = json({ ok: false, error: { code, message: errorMessage(code) } }, status);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.headers.set(k, v);
  }
  return res;
};

export function fileRoute<Context = unknown>(handler: FileHandler<Context>) {
  return (request: Request, context: Context): Promise<Response> =>
    withRequestContext(request, async () => {
      try {
        const safe = request.method === "GET" || request.method === "HEAD";
        if (!safe && !isSameOrigin(request.headers)) {
          logRefusal("files", "cross-origin");
          return refuse(403, "FORBIDDEN");
        }
        const session = await getFileSession();
        if (!session) {
          logRefusal("files", "unauthenticated");
          return refuse(401, "UNAUTHENTICATED");
        }
        enrichRequestContext({ userId: session.userId });
        const slot = takeUserSlot(safe ? "downloads" : "uploads", session.userId);
        if (!slot.allowed) {
          logRefusal("files", "rate-limited");
          return refuse(429, "RATE_LIMITED", retryAfter(slot));
        }
        if (!safe && (await refuseIfReadOnly())) {
          logRefusal("files", "licence-inactive");
          return json(
            { ok: false, error: { code: "LICENCE_INACTIVE", message: licenceMessages.inactive } },
            403,
          );
        }
        return await handler(request, session, context);
      } catch (error) {
        if (isDatabaseUnavailable(error) || isDatabaseTimeout(error)) {
          const message = isDatabaseUnavailable(error)
            ? messages.errors.databaseUnavailable
            : messages.errors.databaseTimeout;
          return json({ ok: false, error: { code: "INTERNAL", message } }, 503);
        }
        console.error("[files] route failed:", safeErrorMeta(error));
        return refuse(500, "INTERNAL");
      }
    });
}
