import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushDeliveryRow } from "@/modules/todo-items/schemas/alert-subscription";

const sendNotification = vi.fn();
const setVapidDetails = vi.fn();

vi.mock("web-push", () => ({
  default: {
    sendNotification: (...args: unknown[]) => sendNotification(...args),
    setVapidDetails: (...args: unknown[]) => setVapidDetails(...args),
  },
}));

vi.mock("../config", () => ({
  getPushConfig: () => ({
    publicKey: "pub",
    privateKey: "priv",
    subject: "mailto:alerts@example.com",
    dispatchToken: "t".repeat(32),
    timeZone: "Africa/Nairobi",
  }),
}));

import {
  isExpiredPushSubscription,
  isPermanentPushFailure,
  PUSH_REQUEST_TIMEOUT_MS,
  sendTodoAlertPush,
} from "../sender";

function makeDelivery(): PushDeliveryRow {
  return {
    AlertSubscriptionId: 7,
    UserId: 2,
    Endpoint: "https://fcm.googleapis.com/fcm/send/sub-7",
    P256dh: "AAAA",
    Auth: "BBBB",
    ExpirationTimeUtc: null,
    TodoAlertId: 70,
    TodoItemId: 700,
    TodoItem: "Submit weekly report",
    AlertDate: new Date("2026-11-18T00:00:00Z"),
  };
}

describe("sendTodoAlertPush", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes the bounded request timeout to web-push", async () => {
    sendNotification.mockResolvedValue(undefined);
    await sendTodoAlertPush(makeDelivery());
    expect(sendNotification).toHaveBeenCalledOnce();
    const options = sendNotification.mock.calls[0]?.[2] as { timeout?: number };
    expect(options.timeout).toBe(PUSH_REQUEST_TIMEOUT_MS);
    expect(PUSH_REQUEST_TIMEOUT_MS).toBe(5_000);
  });

  it("rejects with ETIMEDOUT when web-push stalls beyond PUSH_REQUEST_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    sendNotification.mockImplementation(() => new Promise(() => {}));

    const pending = sendTodoAlertPush(makeDelivery());
    const caught = pending.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(PUSH_REQUEST_TIMEOUT_MS);

    const err = await caught;
    expect(err).toMatchObject({ code: "ETIMEDOUT" });
  });

  it("distinguishes expired (404/410) from permanent rejections (400/401/403/404/410)", () => {
    expect(isExpiredPushSubscription({ statusCode: 404 })).toBe(true);
    expect(isExpiredPushSubscription({ statusCode: 410 })).toBe(true);
    expect(isExpiredPushSubscription({ statusCode: 403 })).toBe(false);

    for (const code of [400, 401, 403, 404, 410]) {
      expect(isPermanentPushFailure({ statusCode: code })).toBe(true);
    }
    expect(isPermanentPushFailure({ statusCode: 429 })).toBe(false);
    expect(isPermanentPushFailure({ statusCode: 500 })).toBe(false);
  });
});
