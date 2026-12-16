import webpush from "web-push";
import { getPushConfig } from "./config";

export interface PushDeliveryTarget {
  TodoAlertId: number;
  TodoItemId: number;
  TodoItem: string | null;
  Endpoint: string;
  P256dh: string;
  Auth: string;
  ExpirationTimeUtc: Date | null;
}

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

/** The push service will never accept this subscription, so it is retired rather than retried. */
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

export async function sendTodoAlertPush(delivery: PushDeliveryTarget): Promise<void> {
  const title = delivery.TodoItem || "To-do alert";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error("Web Push request timed out"), { code: "ETIMEDOUT" }));
    }, PUSH_REQUEST_TIMEOUT_MS);
  });
  try {
    const sendPromise = getWebPushClient().sendNotification(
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
    );
    // Prevent unhandled rejection if the timeout wins the race before sendNotification settles.
    sendPromise.catch(() => undefined);
    await Promise.race([sendPromise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
