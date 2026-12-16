import { randomBytes } from "node:crypto";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import {
  AppError,
  isDatabaseTimeout,
  isDatabaseUnavailable,
  type AppErrorCode,
} from "@/lib/errors";
import { retryAfter } from "@/lib/http-replies";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { logRefusal } from "@/lib/refusal-log";
import { takeUserSlot } from "@/lib/rate-limit";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { listCrossLinksForLocation } from "@/modules/cross-links/repository/cross-links";
import { listPageNotesForLocation } from "@/modules/cross-links/repository/page-notes";
import { listCrossLinksInput } from "@/modules/cross-links/schemas/cross-link";

/**
 * GET /api/cross-links/stickies — the links and page notes touching one screen.
 *
 * A page arrives with the stickies it opened on, read in the layout; this is
 * what the board uses once the screen moves, and when another window saves. A
 * browser sends Server Actions one at a time, so the same read dispatched as an
 * action queued ahead of the user's own writes: a slow load left a column
 * resize, or any other save on the page, never sent. A plain GET leaves that
 * queue free.
 *
 * Inside the proxy matcher (src/proxy.ts), so the proxy's gate runs first; the
 * checks here are the ones the action carried: a session, the global
 * cross-links:read role, and the actor's own read quota, kept apart from the
 * action quota so page loads never spend what saves need. Access inside a
 * project stays the procs' call, through the userId handed to the repository.
 * Every answer is JSON and never cached: it is one user's data.
 */
export const dynamic = "force-dynamic";

type RefusalCode = Extract<
  AppErrorCode,
  "UNAUTHENTICATED" | "FORBIDDEN" | "RATE_LIMITED" | "VALIDATION" | "INTERNAL"
>;

const NO_STORE = { "Cache-Control": "no-store" };

const refuse = (status: number, code: RefusalCode, headers: Record<string, string> = {}) =>
  Response.json(
    { ok: false, error: { code, message: messages.errors[code] } },
    { status, headers: { ...NO_STORE, ...headers } },
  );

function idOrNull(raw: string | null): number | null {
  if (raw === null || raw === "") return null;
  return parsePositiveInt32(raw) ?? Number.NaN;
}

const KEYS = ["moduleKey", "projectId", "entityId"] as const;

function failure(error: unknown): Response {
  if (error instanceof AppError && error.code === "FORBIDDEN_ROW") return refuse(403, "FORBIDDEN");
  if (isDatabaseUnavailable(error) || isDatabaseTimeout(error)) {
    const message = isDatabaseUnavailable(error)
      ? messages.errors.databaseUnavailable
      : messages.errors.databaseTimeout;
    return Response.json(
      { ok: false, error: { code: "INTERNAL", message } },
      { status: 503, headers: NO_STORE },
    );
  }
  const meta = safeErrorMeta(error);
  console.error("[stickies] failed:", {
    reference: randomBytes(4).toString("hex"),
    reason: meta.message,
    ...(meta.code ? { code: meta.code } : {}),
  });
  return refuse(500, "INTERNAL");
}

export async function GET(request: Request) {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) {
        logRefusal("stickies", "unauthenticated");
        return refuse(401, "UNAUTHENTICATED");
      }
      enrichRequestContext({ userId: session.userId });
      if (!can(session.role, "cross-links:read")) {
        logRefusal("stickies", "forbidden");
        return refuse(403, "FORBIDDEN");
      }
      const slot = takeUserSlot("reads", session.userId);
      if (!slot.allowed) {
        logRefusal("stickies", "rate-limited");
        return refuse(429, "RATE_LIMITED", retryAfter(slot));
      }

      const params = new URL(request.url).searchParams;
      if (KEYS.some((key) => params.getAll(key).length > 1)) return refuse(400, "VALIDATION");
      const parsed = listCrossLinksInput.safeParse({
        moduleKey: params.get("moduleKey"),
        projectId: idOrNull(params.get("projectId")),
        entityId: idOrNull(params.get("entityId")),
      });
      if (!parsed.success) return refuse(400, "VALIDATION");

      const [links, notes] = await Promise.all([
        listCrossLinksForLocation(parsed.data, session.userId),
        listPageNotesForLocation(parsed.data, session.userId),
      ]);
      return Response.json({ ok: true, data: { links, notes } }, { headers: NO_STORE });
    } catch (error) {
      return failure(error);
    }
  });
}
