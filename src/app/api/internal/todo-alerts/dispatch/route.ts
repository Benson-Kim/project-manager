import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { wallClockInZone } from "@/lib/local-time";
import { safeErrorMeta } from "@/lib/log";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { getPushConfig } from "@/lib/push/config";
import { isExpiredPushSubscription, sendTodoAlertPush } from "@/lib/push/sender";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import {
  deactivateAlertSubscription,
  listDuePushDeliveries,
  recordAlertSubscriptionDelivery,
  type PushDeliveryCursor,
} from "@/modules/todo-items/repository/alert-subscriptions";
import type { PushDeliveryRow } from "@/modules/todo-items/schemas/alert-subscription";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const DISPATCH_CONCURRENCY = 8;
const DISPATCH_BAD_TOKEN_LIMIT = 10;

let dispatchInFlight = false;
// Each run takes one bounded page and the next run starts after it, so deliveries that keep
// failing at the front of the due list cannot starve the ones behind them.
let resumeAfter: PushDeliveryCursor | null = null;

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function hasDispatchToken(request: Request, expected: string): boolean {
  const value = request.headers.get("authorization");
  if (!value?.startsWith("Bearer ")) return false;
  const supplied = sha256Digest(value.slice("Bearer ".length));
  const target = sha256Digest(expected);
  return supplied.length === target.length && timingSafeEqual(supplied, target);
}

function isPermanentRejection(error: unknown): boolean {
  if (isExpiredPushSubscription(error)) return true;
  if (!error || typeof error !== "object" || !("statusCode" in error)) return false;
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  return statusCode === 400 || statusCode === 401 || statusCode === 403;
}

function clientBucketKey(request: Request): string {
  try {
    const { ip } = resolveTrustedIp(request.headers, getEnv().TRUSTED_PROXY_COUNT);
    return `dispatch:auth:${ip}`;
  } catch {
    return "dispatch:auth:unknown";
  }
}

async function dispatchOne(
  delivery: PushDeliveryRow,
): Promise<{ sent: number; failed: number; retired: number }> {
  try {
    await sendTodoAlertPush(delivery);
    await recordAlertSubscriptionDelivery(
      delivery.AlertSubscriptionId,
      delivery.TodoAlertId,
      delivery.AlertDate,
      delivery.UserId,
    ).catch((err) => {
      console.warn("[alerts] recordDelivery failed:", {
        alertSubscriptionId: delivery.AlertSubscriptionId,
        ...safeErrorMeta(err),
      });
    });
    return { sent: 1, failed: 0, retired: 0 };
  } catch (error) {
    if (isPermanentRejection(error)) {
      await deactivateAlertSubscription(delivery.AlertSubscriptionId, delivery.UserId).catch(
        (err) => {
          console.warn("[alerts] deactivateSubscription failed:", {
            alertSubscriptionId: delivery.AlertSubscriptionId,
            ...safeErrorMeta(err),
          });
        },
      );
      return { sent: 0, failed: 0, retired: 1 };
    }
    const statusCode =
      error && typeof error === "object" && "statusCode" in error
        ? (error as { statusCode?: unknown }).statusCode
        : "unknown";
    console.error("[alerts] push send failed:", {
      statusCode,
      alertSubscriptionId: delivery.AlertSubscriptionId,
      ...safeErrorMeta(error),
    });
    return { sent: 0, failed: 1, retired: 0 };
  }
}

/**
 * Called by a trusted scheduler once per minute. It is intentionally separate
 * from user-facing auth: the bearer token is a server-only secret and the
 * route is the wake-up for the event-driven Web Push sender.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const config = getPushConfig();
  if (!config) {
    return NextResponse.json(
      { error: "Push dispatch is not configured" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!hasDispatchToken(request, config.dispatchToken)) {
    const authSlot = takeSlot(clientBucketKey(request), DISPATCH_BAD_TOKEN_LIMIT);
    if (!authSlot.allowed) {
      logRefusal("dispatch", "rate-limited");
      return NextResponse.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: { ...NO_STORE, "Retry-After": String(authSlot.retryAfterSeconds) },
        },
      );
    }
    logRefusal("dispatch", "bad-token");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const localNow = wallClockInZone(config.timeZone);
  if (!localNow) {
    return NextResponse.json(
      { error: "Time zone is not valid" },
      { status: 503, headers: NO_STORE },
    );
  }

  if (dispatchInFlight) {
    return NextResponse.json(
      { error: "Push dispatch already running" },
      { status: 409, headers: NO_STORE },
    );
  }
  dispatchInFlight = true;

  try {
    const { deliveries, skipped, next } = await listDuePushDeliveries(localNow, resumeAfter);
    resumeAfter = next ?? null;
    let sent = 0;
    let failed = 0;
    let retired = 0;

    for (let i = 0; i < deliveries.length; i += DISPATCH_CONCURRENCY) {
      const results = await Promise.allSettled(
        deliveries.slice(i, i + DISPATCH_CONCURRENCY).map(dispatchOne),
      );
      for (const r of results) {
        if (r.status === "fulfilled") {
          sent += r.value.sent;
          failed += r.value.failed;
          retired += r.value.retired;
        } else {
          failed += 1;
        }
      }
    }

    return NextResponse.json(
      { attempted: deliveries.length, sent, failed, retired, skipped },
      { headers: NO_STORE },
    );
  } finally {
    dispatchInFlight = false;
  }
}
