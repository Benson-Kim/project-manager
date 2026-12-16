import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { badTokenBucket, hasDispatchToken } from "@/lib/dispatch-auth";
import { NO_STORE, retryAfter } from "@/lib/http-replies";
import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { safeErrorMeta } from "@/lib/log";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { withRequestContext } from "@/lib/request-context";
import { readSyncJobToken, syncAllConnections } from "@/modules/calendar-sync/sync-job";
import { calendarSyncRuntime } from "@/modules/calendar-sync/sync-runtime";

export const runtime = "nodejs";

const AREA = "calendar-sync-run";
const BAD_TOKEN_LIMIT = 10;

let runInFlight = false;

/**
 * Called by a trusted scheduler every few minutes on the server edition: syncs every connected
 * calendar as its owner. The bearer token is a server-only secret, separate from user sign-in.
 * Syncing moves to-dos, so a read-only licence skips the run.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    const token = readSyncJobToken();
    const sync = calendarSyncRuntime();
    if (!token || !sync.cipher) {
      return NextResponse.json(
        { error: "Calendar sync is not configured" },
        { status: 503, headers: NO_STORE },
      );
    }
    if (!hasDispatchToken(request, token)) {
      const slot = takeSlot(badTokenBucket(AREA, request), BAD_TOKEN_LIMIT);
      if (!slot.allowed) {
        logRefusal(AREA, "rate-limited");
        return NextResponse.json(
          { error: "Too many requests" },
          { status: 429, headers: retryAfter(slot) },
        );
      }
      logRefusal(AREA, "bad-token");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
    }

    if (runInFlight) {
      return NextResponse.json(
        { error: "Calendar sync already running" },
        { status: 409, headers: NO_STORE },
      );
    }
    runInFlight = true;

    try {
      if (await refuseIfReadOnly()) {
        return NextResponse.json({ skipped: "read-only" }, { headers: NO_STORE });
      }
      const startedAt = Date.now();
      const summary = await syncAllConnections(
        { config: sync.config, cipher: sync.cipher },
        { fetch, now: new Date() },
      );
      console.info("[calendar-sync] background run:", {
        ...summary,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(summary, { headers: NO_STORE });
    } catch (err) {
      const reference = randomBytes(4).toString("hex");
      console.error("[calendar-sync] background run failed:", { reference, ...safeErrorMeta(err) });
      return NextResponse.json(
        { error: "Calendar sync failed", reference },
        { status: 500, headers: NO_STORE },
      );
    } finally {
      runInFlight = false;
    }
  });
}
