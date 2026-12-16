import { execProc } from "@/lib/db";
import { createThrottledLogger } from "@/lib/log";
import {
  pushDeliveryRowSchema,
  pushSubscriptionInput,
  type PushDeliveryRow,
  type PushSubscriptionInput,
} from "../schemas/alert-subscription";

export async function upsertAlertSubscription(
  input: PushSubscriptionInput,
  actorUserId: number,
): Promise<void> {
  const parsed = pushSubscriptionInput.parse(input);
  await execProc("usp_AlertSubscription_Upsert", {
    Endpoint: parsed.endpoint,
    P256dh: parsed.keys.p256dh,
    Auth: parsed.keys.auth,
    ExpirationTimeUtc: parsed.expirationTime ? new Date(parsed.expirationTime) : null,
    ActorUserId: actorUserId,
  });
}

export interface PushDeliveryCursor {
  todoAlertId: number;
  alertSubscriptionId: number;
}

export interface DuePushDeliveries {
  deliveries: PushDeliveryRow[];
  skipped: number;
  /** Where the next page starts, or null once this page reached the end of the due list. */
  next: PushDeliveryCursor | null;
}

export const PUSH_DELIVERY_BATCH = 200;

function cursorAfter(row: unknown): PushDeliveryCursor | null {
  const { TodoAlertId, AlertSubscriptionId } = (row ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(TodoAlertId) || !Number.isSafeInteger(AlertSubscriptionId)) {
    return null;
  }
  return {
    todoAlertId: TodoAlertId as number,
    alertSubscriptionId: AlertSubscriptionId as number,
  };
}

const skippedLogThrottle = createThrottledLogger({ intervalMs: 60_000 });

export async function listDuePushDeliveries(
  localNow: Date,
  after: PushDeliveryCursor | null = null,
): Promise<DuePushDeliveries> {
  const rows = await execProc<PushDeliveryRow>("usp_TodoAlert_ListPushDeliveries", {
    LocalNow: localNow,
    BatchSize: PUSH_DELIVERY_BATCH,
    AfterTodoAlertId: after?.todoAlertId ?? null,
    AfterAlertSubscriptionId: after?.alertSubscriptionId ?? null,
  });
  const deliveries: PushDeliveryRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    const parsed = pushDeliveryRowSchema.safeParse(row);
    if (parsed.success) {
      deliveries.push(parsed.data);
    } else {
      skipped += 1;
      const alertSubscriptionId = (row as { AlertSubscriptionId?: unknown }).AlertSubscriptionId;
      if (skippedLogThrottle.shouldLog(`malformed:${String(alertSubscriptionId ?? "unknown")}`)) {
        console.warn("[alerts] skipped a malformed subscription row:", {
          alertSubscriptionId,
          todoAlertId: (row as { TodoAlertId?: unknown }).TodoAlertId,
        });
      }
    }
  }
  const next = rows.length >= PUSH_DELIVERY_BATCH ? cursorAfter(rows[rows.length - 1]) : null;
  return { deliveries, skipped, next };
}

export async function deactivateAlertSubscription(
  alertSubscriptionId: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_AlertSubscription_Deactivate", {
    AlertSubscriptionId: alertSubscriptionId,
    ActorUserId: actorUserId,
  });
}

/**
 * Record a successful Web Push of one alert to one subscription for a local day, so later
 * same-day scheduler invocations skip it while other alerts due that day are still sent.
 */
export async function claimPushDispatch(
  holderToken: string,
  leaseSeconds = 300,
): Promise<{ acquired: boolean; resumeAfter: PushDeliveryCursor | null }> {
  const rows = await execProc<{
    Acquired: boolean;
    AfterTodoAlertId: number | null;
    AfterAlertSubscriptionId: number | null;
  }>("usp_TodoAlert_ClaimPushDispatch", {
    HolderToken: holderToken,
    LeaseSeconds: leaseSeconds,
  });
  const row = rows[0];
  if (!row?.Acquired) return { acquired: false, resumeAfter: null };
  const resumeAfter =
    typeof row.AfterTodoAlertId === "number" && typeof row.AfterAlertSubscriptionId === "number"
      ? { todoAlertId: row.AfterTodoAlertId, alertSubscriptionId: row.AfterAlertSubscriptionId }
      : null;
  return { acquired: true, resumeAfter };
}

export async function completePushDispatch(
  holderToken: string,
  updateCursor: boolean,
  next: PushDeliveryCursor | null,
): Promise<void> {
  await execProc("usp_TodoAlert_CompletePushDispatch", {
    HolderToken: holderToken,
    UpdateCursor: updateCursor,
    AfterTodoAlertId: next?.todoAlertId ?? null,
    AfterAlertSubscriptionId: next?.alertSubscriptionId ?? null,
  });
}

export async function recordAlertSubscriptionDelivery(
  alertSubscriptionId: number,
  todoAlertId: number,
  alertDate: Date,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_AlertSubscription_RecordDelivery", {
    AlertSubscriptionId: alertSubscriptionId,
    TodoAlertId: todoAlertId,
    AlertDate: alertDate,
    ActorUserId: actorUserId,
  });
}

/**
 * Retire all active push subscriptions for a user.  Called on logout and on
 * password change so a signed-out shared browser immediately stops receiving
 * that user's to-do notifications.
 */
export async function deactivateAlertSubscriptionsByUser(
  userId: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_AlertSubscription_DeactivateByUser", {
    UserId: userId,
    ActorUserId: actorUserId,
  });
}
