import webpush from "web-push";
import type { PushDeliveryRow } from "@/modules/todo-items/schemas/alert-subscription";
import { getPushConfig } from "./config";

export const PUSH_REQUEST_TIMEOUT_MS = 5_000;

let configuredFingerprint: string | undefined;

function getWebPushClient(): typeof webpush {
  const config = getPushConfig();
  if (!config) throw new Error("Web Push configuration is incomplete");
  const fingerprint = `${config.subject}\n${config.publicKey}\n${config.privateKey}`;
  if (configuredFingerprint !== fingerprint) {
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
    configuredFingerprint = fingerprint;
  }
  return webpush;
}

export function isExpiredPushSubscription(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return false;
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  return statusCode === 404 || statusCode === 410;
}

export function isPermanentPushFailure(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return false;
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  return (
    statusCode === 400 ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404 ||
    statusCode === 410
  );
}

export async function sendTodoAlertPush(delivery: PushDeliveryRow): Promise<void> {
  const title = delivery.TodoItem || "To-do alert";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error("Web Push request timed out"), { code: "ETIMEDOUT" }));
    }, PUSH_REQUEST_TIMEOUT_MS);
  });
  try {
    await Promise.race([
      getWebPushClient().sendNotification(
        {
          endpoint: delivery.Endpoint,
          expirationTime: delivery.ExpirationTimeUtc?.getTime() ?? null,
          keys: { p256dh: delivery.P256dh, auth: delivery.Auth },
        },
        JSON.stringify({
          todoAlertId: delivery.TodoAlertId,
          todoItemId: delivery.TodoItemId,
          title,
          body: "Your to-do alert is due. Click to open.",
        }),
        Object.assign(
          { TTL: 3600, urgency: "normal" as const },
          { timeout: PUSH_REQUEST_TIMEOUT_MS },
        ),
      ),
      timeout,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
