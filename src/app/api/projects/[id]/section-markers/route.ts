import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/provider";
import { isDatabaseOutage } from "@/lib/errors";
import { NO_STORE, retryAfter } from "@/lib/http-replies";
import { safeErrorMeta } from "@/lib/log";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { takeUserSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { listSectionContent } from "@/modules/projects/repository/section-markers";

/**
 * GET /api/projects/[id]/section-markers — what each section of a project holds, for the menu
 * markers. A route and not a server action so it never queues ahead of a navigation. A missing
 * project, one the reader cannot open and any other failure all answer an empty list.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    const empty = (status = 200, headers: Record<string, string> = NO_STORE) =>
      NextResponse.json([], { status, headers });
    try {
      const session = await auth.getSession();
      if (!session) {
        logRefusal("section-markers", "unauthenticated");
        return empty(401);
      }
      enrichRequestContext({ userId: session.userId });

      const slot = takeUserSlot("reads", session.userId);
      if (!slot.allowed) {
        logRefusal("section-markers", "rate-limited");
        return empty(429, retryAfter(slot));
      }

      const projectId = parsePositiveInt32((await params).id);
      if (projectId === null) return empty();

      return NextResponse.json(await listSectionContent(projectId, session.userId), {
        headers: NO_STORE,
      });
    } catch (error) {
      const meta = safeErrorMeta(error);
      console.error("[section-markers] failed:", {
        reference: randomBytes(4).toString("hex"),
        reason: meta.message,
        ...(meta.code ? { code: meta.code } : {}),
      });
      return empty(isDatabaseOutage(error) ? 503 : 200);
    }
  });
}
