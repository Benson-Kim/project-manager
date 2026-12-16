import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/provider";
import { isDatabaseOutage } from "@/lib/errors";
import { NO_STORE, retryAfter } from "@/lib/http-replies";
import { parseLocalWallClock } from "@/lib/local-time";
import { safeErrorMeta } from "@/lib/log";
import { app } from "@/lib/messages/common";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { evaluateEscalationsWhenDue } from "@/modules/escalations/evaluate-when-due";
import { getDueAlerts } from "@/modules/todo-items/repository/todo-items";

/**
 * GET /api/due-alerts?now=YYYY-MM-DDTHH:mm:ss
 *
 * The open app's alarm poll (useAlertPoller, every 30 s) and the foreground
 * fallback where Web Push is unavailable. `now` is the browser's wall clock:
 * alert dates and times are wall-clock values as the user typed them, so the
 * proc compares against the user's own now (it falls back to UTC when `now` is
 * missing or implausible). Returns the authenticated user's due alerts — the
 * alerts they set and those on their own to-dos. 401 when unauthenticated (SW
 * skips silently), 429 when over read quota. Never throws or leaks DB details —
 * returns an empty array on repository errors. It also wakes the project escalation run, at
 * most once per interval for the whole server and without waiting for it.
 */

export async function GET(request: NextRequest): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    try {
      const session = await auth.getSession();
      if (!session) {
        logRefusal("due-alerts", "unauthenticated");
        return NextResponse.json([], { status: 401, headers: NO_STORE });
      }
      enrichRequestContext({ userId: session.userId });

      const slot = takeUserSlot("reads", session.userId);
      if (!slot.allowed) {
        logRefusal("due-alerts", "rate-limited");
        return NextResponse.json([], {
          status: 429,
          headers: retryAfter(slot),
        });
      }

      void evaluateEscalationsWhenDue();

      const localNow = parseLocalWallClock(request.nextUrl.searchParams.get("now"));
      const rows = await getDueAlerts(session.userId, localNow);

      const alerts = rows.map((r) => ({
        todoAlertId: r.TodoAlertId,
        todoItemId: r.TodoItemId,
        title: r.TodoItem ?? app.untitled,
        rowVer: r.RowVer,
      }));

      return NextResponse.json(alerts, { headers: NO_STORE });
    } catch (error) {
      const meta = safeErrorMeta(error);
      console.error("[due-alerts] failed:", {
        reference: randomBytes(4).toString("hex"),
        reason: meta.message,
        ...(meta.code ? { code: meta.code } : {}),
      });
      if (isDatabaseOutage(error)) {
        return NextResponse.json([], { status: 503, headers: NO_STORE });
      }
      return NextResponse.json([], { headers: NO_STORE });
    }
  });
}
