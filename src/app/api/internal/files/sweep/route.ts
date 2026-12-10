import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv, uploadsEnabled } from "@/lib/env";
import { uploadsRoot } from "@/lib/files/store";
import { SWEEP_GRACE_DAYS, sweepOrphanFiles } from "@/lib/files/sweep";
import { getFileSweepConfig } from "@/lib/files/sweep-config";
import { SweepCooldownError, withSweepGuard } from "@/lib/files/sweep-guard";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { listRetainedHashesSystem, recordFileSweepAudit } from "@/modules/file-storage/repository/sweep";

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
 * Called by a trusted scheduler to prune orphan attachment blobs on disk.
 * Protected with a constant-time bearer token compare and shared single-flight
 * + cooldown locking via withSweepGuard().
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

  if (!uploadsEnabled()) {
    return NextResponse.json(
      { skipped: "uploads-disabled", deleted: 0, kept: 0, tempDeleted: 0 },
      { headers: NO_STORE },
    );
  }

  try {
    const result = await withSweepGuard(async () => {
      const retained = await listRetainedHashesSystem(SWEEP_GRACE_DAYS);
      const summary = await sweepOrphanFiles(await uploadsRoot(), retained, {
        graceDays: SWEEP_GRACE_DAYS,
      });
      await recordFileSweepAudit({
        ...summary,
        source: "scheduled",
        actorUserId: null,
      });
      return summary;
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof SweepCooldownError) {
      return NextResponse.json({ error: err.message }, { status: 409, headers: NO_STORE });
    }
    throw err;
  }
}
