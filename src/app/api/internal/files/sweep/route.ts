import { NextResponse } from "next/server";
import { badTokenBucket, hasDispatchToken } from "@/lib/dispatch-auth";
import { uploadsEnabled } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getFileSweepConfig } from "@/lib/files/sweep-config";
import { SweepCooldownError } from "@/lib/files/sweep-guard";
import { NO_STORE, retryAfter } from "@/lib/http-replies";
import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { safeErrorMeta } from "@/lib/log";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { withRequestContext } from "@/lib/request-context";
import { runFileSweep } from "@/modules/file-storage/run-file-sweep";

export const runtime = "nodejs";

const SWEEP_BAD_TOKEN_LIMIT = 10;

/**
 * Called by a trusted scheduler or the desktop idle timer to prune orphan
 * attachment blobs on disk. Protected with a constant-time bearer token
 * compare; runFileSweep() keeps it to one sweep at a time.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    const config = getFileSweepConfig();
    if (!config) {
      return NextResponse.json(
        { error: "Orphan file sweep is not configured" },
        { status: 503, headers: NO_STORE },
      );
    }
    if (!hasDispatchToken(request, config.sweepToken)) {
      const authSlot = takeSlot(badTokenBucket("files-sweep", request), SWEEP_BAD_TOKEN_LIMIT);
      if (!authSlot.allowed) {
        logRefusal("files-sweep", "rate-limited");
        return NextResponse.json(
          { error: "Too many requests" },
          {
            status: 429,
            headers: retryAfter(authSlot),
          },
        );
      }
      logRefusal("files-sweep", "bad-token");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
    }

    const rawSource = new URL(request.url).searchParams.get("source");
    if (rawSource !== null && rawSource !== "scheduled" && rawSource !== "desktop") {
      return NextResponse.json(
        { error: "Invalid sweep source" },
        { status: 400, headers: NO_STORE },
      );
    }
    const source: "scheduled" | "desktop" =
      rawSource === "desktop" && Boolean(process.env.BACKUP_STATUS_FILE?.trim())
        ? "desktop"
        : "scheduled";

    if (!uploadsEnabled()) {
      return NextResponse.json(
        { skipped: "uploads-disabled", deleted: 0, kept: 0, tempDeleted: 0 },
        { headers: NO_STORE },
      );
    }
    if (await refuseIfReadOnly()) {
      return NextResponse.json(
        { skipped: "read-only", deleted: 0, kept: 0, tempDeleted: 0 },
        { headers: NO_STORE },
      );
    }

    try {
      const result = await runFileSweep({ source, actorUserId: null });
      return NextResponse.json(result, { headers: NO_STORE });
    } catch (err) {
      if (
        err instanceof SweepCooldownError ||
        (err instanceof AppError && err.code === "CONFLICT")
      ) {
        return NextResponse.json({ error: err.message }, { status: 409, headers: NO_STORE });
      }
      console.error("[files-sweep] sweep failed:", safeErrorMeta(err));
      return NextResponse.json(
        { error: "Orphan file sweep failed" },
        { status: 500, headers: NO_STORE },
      );
    }
  });
}
