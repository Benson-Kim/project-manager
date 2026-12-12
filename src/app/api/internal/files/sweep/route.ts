import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv, uploadsEnabled } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { uploadsRoot } from "@/lib/files/store";
import { SWEEP_GRACE_DAYS, sweepOrphanFiles } from "@/lib/files/sweep";
import { getFileSweepConfig } from "@/lib/files/sweep-config";
import { SweepCooldownError, withSweepGuard } from "@/lib/files/sweep-guard";
import { safeErrorMeta } from "@/lib/log";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import {
  listRetainedHashesSystem,
  recordFileSweepAudit,
  withFileSweepLock,
} from "@/modules/file-storage/repository/sweep";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const SWEEP_BAD_TOKEN_LIMIT = 10;

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function hasSweepToken(request: Request, expected: string): boolean {
  const value = request.headers.get("authorization");
  if (!value?.startsWith("Bearer ")) return false;
  const supplied = sha256Digest(value.slice("Bearer ".length));
  const target = sha256Digest(expected);
  return supplied.length === target.length && timingSafeEqual(supplied, target);
}

function clientBucketKey(request: Request): string {
  try {
    const { ip } = resolveTrustedIp(request.headers, getEnv().TRUSTED_PROXY_COUNT);
    return `files-sweep:auth:${ip}`;
  } catch {
    return "files-sweep:auth:unknown";
  }
}

/**
 * Called by a trusted scheduler or the desktop idle timer to prune orphan
 * attachment blobs on disk. Protected with a constant-time bearer token
 * compare, in-process single-flight + cooldown locking via withSweepGuard(),
 * and cross-session SQL sp_getapplock('file-sweep') via withFileSweepLock().
 */
export async function POST(request: Request): Promise<NextResponse> {
  const config = getFileSweepConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Orphan file sweep is not configured" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!hasSweepToken(request, config.sweepToken)) {
    const authSlot = takeSlot(clientBucketKey(request), SWEEP_BAD_TOKEN_LIMIT);
    if (!authSlot.allowed) {
      logRefusal("files-sweep", "rate-limited");
      return NextResponse.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: { ...NO_STORE, "Retry-After": String(authSlot.retryAfterSeconds) },
        },
      );
    }
    logRefusal("files-sweep", "bad-token");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const rawSource = new URL(request.url).searchParams.get("source");
  if (rawSource !== null && rawSource !== "scheduled" && rawSource !== "desktop") {
    return NextResponse.json({ error: "Invalid sweep source" }, { status: 400, headers: NO_STORE });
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

  try {
    const result = await withSweepGuard(() =>
      withFileSweepLock(async (tx) => {
        const retained = await listRetainedHashesSystem(SWEEP_GRACE_DAYS, tx);
        const summary = await sweepOrphanFiles(await uploadsRoot(), retained, {
          graceDays: SWEEP_GRACE_DAYS,
        });
        await recordFileSweepAudit(
          {
            ...summary,
            source,
            actorUserId: null,
          },
          tx,
        );
        return summary;
      }),
    );
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof SweepCooldownError || (err instanceof AppError && err.code === "CONFLICT")) {
      return NextResponse.json({ error: err.message }, { status: 409, headers: NO_STORE });
    }
    console.error("[files-sweep] sweep failed:", safeErrorMeta(err));
    return NextResponse.json(
      { error: "Orphan file sweep failed" },
      { status: 500, headers: NO_STORE },
    );
  }
}
