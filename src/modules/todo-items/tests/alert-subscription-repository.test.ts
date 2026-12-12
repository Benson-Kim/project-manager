import { beforeEach, describe, expect, it, vi } from "vitest";

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({ execProc: (...args: unknown[]) => execProc(...args) }));

import { PUSH_DELIVERY_BATCH, listDuePushDeliveries } from "../repository/alert-subscriptions";

const row = (id: number, endpoint = "https://fcm.googleapis.com/fcm/send/abc") => ({
  AlertSubscriptionId: id,
  UserId: 1,
  Endpoint: endpoint,
  P256dh: "AAAA",
  Auth: "BBBB",
  ExpirationTimeUtc: null,
  TodoAlertId: id,
  TodoItemId: id,
  TodoItem: "Task",
  AlertDate: new Date("2026-11-18T00:00:00Z"),
});

describe("listDuePushDeliveries", () => {
  beforeEach(() => {
    execProc.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("passes the wall clock to the proc", async () => {
    execProc.mockResolvedValue([]);
    const now = new Date("2026-11-18T00:30:00Z");
    await listDuePushDeliveries(now);
    expect(execProc).toHaveBeenCalledWith("usp_TodoAlert_ListPushDeliveries", {
      LocalNow: now,
      BatchSize: PUSH_DELIVERY_BATCH,
      AfterTodoAlertId: null,
      AfterAlertSubscriptionId: null,
    });
  });

  it("asks for the page after the given row", async () => {
    execProc.mockResolvedValue([]);
    const now = new Date("2026-11-18T00:30:00Z");
    await listDuePushDeliveries(now, { todoAlertId: 40, alertSubscriptionId: 7 });
    expect(execProc).toHaveBeenCalledWith("usp_TodoAlert_ListPushDeliveries", {
      LocalNow: now,
      BatchSize: PUSH_DELIVERY_BATCH,
      AfterTodoAlertId: 40,
      AfterAlertSubscriptionId: 7,
    });
  });

  it("points the next page after the last row of a full page, malformed or not", async () => {
    const rows = Array.from({ length: PUSH_DELIVERY_BATCH }, (_, i) => row(i + 1));
    rows[rows.length - 1] = row(PUSH_DELIVERY_BATCH, "https://example.com/not-a-push-service");
    execProc.mockResolvedValue(rows);
    const result = await listDuePushDeliveries(new Date());
    expect(result.next).toEqual({
      todoAlertId: PUSH_DELIVERY_BATCH,
      alertSubscriptionId: PUSH_DELIVERY_BATCH,
    });
    expect(result.deliveries).toHaveLength(PUSH_DELIVERY_BATCH - 1);
  });

  it("starts again from the front once a page comes back short", async () => {
    execProc.mockResolvedValue([row(1), row(2)]);
    const result = await listDuePushDeliveries(new Date(), {
      todoAlertId: 0,
      alertSubscriptionId: 0,
    });
    expect(result.next).toBeNull();
  });

  it("keeps the valid rows and counts a malformed one as skipped", async () => {
    execProc.mockResolvedValue([row(1), row(2, "https://example.com/not-a-push-service"), row(3)]);
    const result = await listDuePushDeliveries(new Date());
    expect(result.deliveries.map((d) => d.AlertSubscriptionId)).toEqual([1, 3]);
    expect(result.skipped).toBe(1);
  });
});
