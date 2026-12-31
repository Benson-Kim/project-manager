import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { safeErrorMeta } from "@/lib/log";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { type ConnectOutcome, connectOutcomePath } from "@/modules/calendar-sync/connect-outcome";
import { finishCalendarConnect } from "@/modules/calendar-sync/finish-connect";
import { PENDING_COOKIE } from "@/modules/calendar-sync/two-way/pending-authorization";

/**
 * GET /api/calendar-sync/callback?code=…&state=…
 *
 * Where Google or Outlook sends the browser back after sign-in (on the desktop app the local
 * listener forwards it here). The pending sign-in cookie is cleared whatever happens, and the
 * browser goes to the calendar card in Settings with the outcome.
 */
const NO_STORE = { "Cache-Control": "no-store" };
const AREA = "calendar-sync-callback";

function seeOther(location: string): NextResponse {
  const response = new NextResponse(null, {
    status: 303,
    headers: { ...NO_STORE, Location: location },
  });
  response.cookies.set(PENDING_COOKIE, "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
  });
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    const session = await auth.getSession();
    if (!session) {
      logRefusal(AREA, "unauthenticated");
      return seeOther("/login");
    }
    enrichRequestContext({ userId: session.userId });
    if (!can(session.role, "todo-items:read")) {
      logRefusal(AREA, "forbidden");
      return seeOther(connectOutcomePath("refused"));
    }
    if (await refuseIfReadOnly()) {
      logRefusal(AREA, "licence-read-only");
      return seeOther(connectOutcomePath("refused"));
    }
    const slot = takeUserSlot("actions", session.userId);
    if (!slot.allowed) {
      logRefusal(AREA, "rate-limited");
      return seeOther(connectOutcomePath("unavailable"));
    }

    const params = request.nextUrl.searchParams;
    let outcome: ConnectOutcome;
    try {
      outcome = await finishCalendarConnect(
        session.userId,
        {
          cookie: request.cookies.get(PENDING_COOKIE)?.value,
          state: params.get("state"),
          code: params.get("code"),
          error: params.get("error"),
        },
        { fetch, now: Date.now() },
      );
    } catch (error) {
      const meta = safeErrorMeta(error);
      console.error("[calendar-sync-callback] failed:", {
        reference: randomBytes(4).toString("hex"),
        reason: meta.message,
        ...(meta.code ? { code: meta.code } : {}),
      });
      outcome = "unavailable";
    }
    return seeOther(connectOutcomePath(outcome));
  });
}
