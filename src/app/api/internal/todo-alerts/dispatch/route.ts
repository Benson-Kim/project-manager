import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { badTokenBucket, hasDispatchToken } from "@/lib/dispatch-auth";
import { NO_STORE, retryAfter } from "@/lib/http-replies";
import { jsonRouteError } from "@/lib/http/route-error";
import { wallClockInZone } from "@/lib/local-time";
import { safeErrorMeta } from "@/lib/log";
import { getPushConfig } from "@/lib/push/config";
import { isPermanentPushFailure, sendTodoAlertPush } from "@/lib/push/sender";
import { takeSlot } from "@/lib/rate-limit";
import { logRefusal } from "@/lib/refusal-log";
import { withRequestContext } from "@/lib/request-context";
import {
  claimPushDispatch,
  completePushDispatch,
  deactivateAlertSubscription,
  listDuePushDeliveries,
  recordAlertSubscriptionDelivery,
  type PushDeliveryCursor,
} from "@/modules/todo-items/repository/alert-subscriptions";
import type { PushDeliveryRow } from "@/modules/todo-items/schemas/alert-subscription";
import { evaluateEscalationsWhenDue } from "@/modules/escalations/evaluate-when-due";

export const runtime = "nodejs";

const DISPATCH_CONCURRENCY = 8;
const DISPATCH_BAD_TOKEN_LIMIT = 10;

let dispatchInFlight = false;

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
    if (isPermanentPushFailure(error)) {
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
 * route is the wake-up for the event-driven Web Push sender, and for the project escalation
 * run (at most once per interval; its failure never stops the pushes).
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    const config = getPushConfig();
    if (!config) {
      return NextResponse.json(
        { error: "Push dispatch is not configured" },
        { status: 503, headers: NO_STORE },
      );
    }
    if (!hasDispatchToken(request, config.dispatchToken)) {
      const authSlot = takeSlot(badTokenBucket("dispatch", request), DISPATCH_BAD_TOKEN_LIMIT);
      if (!authSlot.allowed) {
        logRefusal("dispatch", "rate-limited");
        return NextResponse.json(
          { error: "Too many requests" },
          {
            status: 429,
            headers: retryAfter(authSlot),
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
    const holderToken = randomUUID();
    let acquired = false;
    let cursorUpdated = false;
    let nextCursor: PushDeliveryCursor | null = null;

    try {
      const claim = await claimPushDispatch(holderToken);
      if (!claim.acquired) {
        return NextResponse.json(
          { error: "Push dispatch already running" },
          { status: 409, headers: NO_STORE },
        );
      }
      acquired = true;

      await evaluateEscalationsWhenDue();
      const { deliveries, skipped, next } = await listDuePushDeliveries(
        localNow,
        claim.resumeAfter,
      );
      nextCursor = next ?? null;
      cursorUpdated = true;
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
    } catch (err) {
      return jsonRouteError("dispatch", err);
    } finally {
      if (acquired) {
        await completePushDispatch(holderToken, cursorUpdated, nextCursor).catch((err) => {
          console.warn("[alerts] completePushDispatch failed:", safeErrorMeta(err));
        });
      }
      dispatchInFlight = false;
    }
  });
}
