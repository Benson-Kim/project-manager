/**
 * Unit tests for the /api/internal/todo-alerts/dispatch route handler.
 *
 * Covers:
 *  - hasDispatchToken — correct/missing/short tokens
 *  - dispatchOne — sent, failed, retired (expired 404/410) paths
 *  - POST batch loop — counter accumulation across a multi-batch payload
 *  - POST paging — each run starts after the page the previous run stopped at
 *  - POST guards — 503 when unconfigured, 401 when token mismatch
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";
import type { PushDeliveryRow } from "@/modules/todo-items/schemas/alert-subscription";

// ── Mock push config ──────────────────────────────────────────────────────────
const VALID_TOKEN = "a".repeat(32);
let pushConfigured = true;
vi.mock("@/lib/push/config", () => ({
  getPushConfig: () =>
    pushConfigured
      ? {
          publicKey: "pub",
          privateKey: "priv",
          subject: "mailto:test@example.com",
          dispatchToken: VALID_TOKEN,
          timeZone: "Africa/Nairobi",
        }
      : null,
}));

const logRefusal = vi.fn();
vi.mock("@/lib/refusal-log", () => ({
  logRefusal: (...args: unknown[]) => logRefusal(...args),
}));

// ── Mock repository ───────────────────────────────────────────────────────────
const claimPushDispatch = vi.fn();
const completePushDispatch = vi.fn();
const listDuePushDeliveries = vi.fn();
const deactivateAlertSubscription = vi.fn();
const recordAlertSubscriptionDelivery = vi.fn();
vi.mock("@/modules/todo-items/repository/alert-subscriptions", () => ({
  claimPushDispatch: (...args: unknown[]) => claimPushDispatch(...args),
  completePushDispatch: (...args: unknown[]) => completePushDispatch(...args),
  listDuePushDeliveries: (...args: unknown[]) => listDuePushDeliveries(...args),
  deactivateAlertSubscription: (...args: unknown[]) => deactivateAlertSubscription(...args),
  recordAlertSubscriptionDelivery: (...args: unknown[]) => recordAlertSubscriptionDelivery(...args),
}));

// ── Mock sender ───────────────────────────────────────────────────────────────
const sendTodoAlertPush = vi.fn();
vi.mock("@/lib/push/sender", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/push/sender")>()),
  sendTodoAlertPush: (...args: unknown[]) => sendTodoAlertPush(...args),
}));

const evaluateEscalationsWhenDue = vi.fn();
vi.mock("@/modules/escalations/evaluate-when-due", () => ({
  evaluateEscalationsWhenDue: (...args: unknown[]) => evaluateEscalationsWhenDue(...args),
}));

// ── Import under test (after mocks are registered) ───────────────────────────
import { POST } from "../route";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeDelivery(id: number): PushDeliveryRow {
  return {
    AlertSubscriptionId: id,
    UserId: 1,
    Endpoint: "https://fcm.googleapis.com/fcm/send/test",
    P256dh: "AAAA",
    Auth: "BBBB",
    ExpirationTimeUtc: null,
    TodoAlertId: id * 10,
    TodoItemId: id * 100,
    TodoItem: `Task ${id}`,
    AlertDate: new Date("2026-11-18T00:00:00Z"),
  };
}

function due(deliveries: PushDeliveryRow[], skipped = 0) {
  return { deliveries, skipped };
}

function makeRequest(token: string): Request {
  return new Request("http://localhost/api/internal/todo-alerts/dispatch", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
}

describe("POST /api/internal/todo-alerts/dispatch", () => {
  let sharedCursor: { todoAlertId: number; alertSubscriptionId: number } | null = null;
  beforeEach(() => {
    pushConfigured = true;
    sharedCursor = null;
    vi.clearAllMocks();
    resetRateLimits();
    claimPushDispatch.mockImplementation(async () => ({
      acquired: true,
      resumeAfter: sharedCursor,
    }));
    completePushDispatch.mockImplementation(
      async (
        _token: string,
        updateCursor: boolean,
        next: { todoAlertId: number; alertSubscriptionId: number } | null,
      ) => {
        if (updateCursor) sharedCursor = next;
      },
    );
    recordAlertSubscriptionDelivery.mockResolvedValue(undefined);
    deactivateAlertSubscription.mockResolvedValue(undefined);
    evaluateEscalationsWhenDue.mockResolvedValue(undefined);
  });

  // ── Configuration guard ──────────────────────────────────────────────────

  it("returns 503 when push is not configured", async () => {
    pushConfigured = false;
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toMatch(/not configured/i);
    expect(logRefusal).not.toHaveBeenCalled();
  });

  // ── Auth guard ───────────────────────────────────────────────────────────

  it("returns 401 for a missing Authorization header", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    const req = new Request("http://localhost/api/internal/todo-alerts/dispatch", {
      method: "POST",
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 401 for a wrong token", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    const res = await POST(makeRequest("b".repeat(32)));
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token that is the right length but differs", async () => {
    // Ensures timingSafeEqual comparison is exercised, not just length check.
    const almostRight = VALID_TOKEN.slice(0, -1) + "Z";
    const res = await POST(makeRequest(almostRight));
    expect(res.status).toBe(401);
  });

  it.each([
    ["a missing header", new Request("http://localhost/x", { method: "POST" })],
    ["a wrong token", makeRequest("b".repeat(32))],
    ["a near miss", makeRequest(VALID_TOKEN.slice(0, -1) + "Z")],
  ])("logs %s as a bad token and never the token itself", async (_label, req) => {
    await POST(req);
    expect(logRefusal).toHaveBeenCalledExactlyOnceWith("dispatch", "bad-token");
  });

  it("logs nothing for a request with the right token", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    await POST(makeRequest(VALID_TOKEN));
    expect(logRefusal).not.toHaveBeenCalled();
  });

  it("wakes the escalation run with the right token only, before the pushes", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    await POST(makeRequest("wrong"));
    expect(evaluateEscalationsWhenDue).not.toHaveBeenCalled();

    evaluateEscalationsWhenDue.mockResolvedValue(undefined);
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    expect(evaluateEscalationsWhenDue).toHaveBeenCalledTimes(1);
    expect(listDuePushDeliveries).toHaveBeenCalledTimes(1);
  });

  // ── Empty queue ──────────────────────────────────────────────────────────

  it("returns 200 with zero counters when there are no deliveries", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ attempted: 0, sent: 0, failed: 0, retired: 0, skipped: 0 });
    expect(sendTodoAlertPush).not.toHaveBeenCalled();
  });

  // ── dispatchOne paths ────────────────────────────────────────────────────

  it("counts a successful send and stamps delivery", async () => {
    listDuePushDeliveries.mockResolvedValue(due([makeDelivery(1)]));
    sendTodoAlertPush.mockResolvedValue(undefined);
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ attempted: 1, sent: 1, failed: 0, retired: 0, skipped: 0 });
    expect(recordAlertSubscriptionDelivery).toHaveBeenCalledWith(
      1,
      10,
      new Date("2026-11-18T00:00:00Z"),
      1,
    );
    expect(deactivateAlertSubscription).not.toHaveBeenCalled();
  });

  it("counts an expired subscription (404) as retired, not failed", async () => {
    listDuePushDeliveries.mockResolvedValue(due([makeDelivery(2)]));
    const expiredErr = { statusCode: 404, body: "gone" };
    sendTodoAlertPush.mockRejectedValue(expiredErr);
    const res = await POST(makeRequest(VALID_TOKEN));
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ attempted: 1, sent: 0, failed: 0, retired: 1, skipped: 0 });
    expect(deactivateAlertSubscription).toHaveBeenCalledWith(2, 1);
    expect(recordAlertSubscriptionDelivery).not.toHaveBeenCalled();
  });

  it("counts a non-expired push error as failed", async () => {
    listDuePushDeliveries.mockResolvedValue(due([makeDelivery(3)]));
    sendTodoAlertPush.mockRejectedValue({ statusCode: 500 });
    const res = await POST(makeRequest(VALID_TOKEN));
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ attempted: 1, sent: 0, failed: 1, retired: 0, skipped: 0 });
    expect(deactivateAlertSubscription).not.toHaveBeenCalled();
  });

  it("sends the valid rows and reports the skipped ones with status 200", async () => {
    listDuePushDeliveries.mockResolvedValue(due([makeDelivery(1)], 1));
    sendTodoAlertPush.mockResolvedValue(undefined);
    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ attempted: 1, sent: 1, failed: 0, retired: 0, skipped: 1 });
  });

  it("asks for the due list on the organisation's wall clock", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    await POST(makeRequest(VALID_TOKEN));
    const arg = listDuePushDeliveries.mock.calls[0]?.[0] as Date;
    expect(arg).toBeInstanceOf(Date);
    expect(Math.abs(arg.getTime() - Date.now() - 3 * 3600_000)).toBeLessThan(60_000);
  });

  // ── Batch loop accumulation ───────────────────────────────────────────────

  it("accumulates counters correctly across multiple batches (> DISPATCH_CONCURRENCY)", async () => {
    // 10 deliveries: first 8 succeed, next 2 — one expires (retired), one fails.
    const deliveries = Array.from({ length: 10 }, (_, i) => makeDelivery(i + 1));
    listDuePushDeliveries.mockResolvedValue(due(deliveries));

    sendTodoAlertPush.mockImplementation(async (d: ReturnType<typeof makeDelivery>) => {
      const id = d.AlertSubscriptionId;
      if (id === 9) throw { statusCode: 410 }; // expired
      if (id === 10) throw { statusCode: 429 }; // rate-limited / failed
    });

    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ attempted: 10, sent: 8, failed: 1, retired: 1, skipped: 0 });
    // deactivate called only for the 410
    expect(deactivateAlertSubscription).toHaveBeenCalledOnce();
    expect(deactivateAlertSubscription).toHaveBeenCalledWith(9, 1);
    // stamp called for the 8 successes
    expect(recordAlertSubscriptionDelivery).toHaveBeenCalledTimes(8);
  });

  it("sets Cache-Control: no-store on dispatch responses", async () => {
    listDuePushDeliveries.mockResolvedValue(due([]));
    const okRes = await POST(makeRequest(VALID_TOKEN));
    expect(okRes.headers.get("cache-control")).toBe("no-store");

    const badRes = await POST(makeRequest("b".repeat(32)));
    expect(badRes.headers.get("cache-control")).toBe("no-store");

    pushConfigured = false;
    const unconfRes = await POST(makeRequest(VALID_TOKEN));
    expect(unconfRes.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 429 after repeated bad dispatch tokens from the same IP", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await POST(makeRequest("b".repeat(32)));
      expect(res.status).toBe(401);
    }
    const blocked = await POST(makeRequest("b".repeat(32)));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    expect(logRefusal).toHaveBeenLastCalledWith("dispatch", "rate-limited");
  });

  it("returns 409 when a concurrent dispatch run is already in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    listDuePushDeliveries.mockImplementationOnce(async () => {
      await gate;
      return due([]);
    });

    const first = POST(makeRequest(VALID_TOKEN));
    const second = await POST(makeRequest(VALID_TOKEN));
    expect(second.status).toBe(409);
    expect(second.headers.get("cache-control")).toBe("no-store");

    release();
    expect((await first).status).toBe(200);
  });

  it("returns 409 without dispatching when another worker holds the SQL dispatch lease (AUD-REL-H3)", async () => {
    claimPushDispatch.mockResolvedValueOnce({ acquired: false, resumeAfter: null });

    const res = await POST(makeRequest(VALID_TOKEN));
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(evaluateEscalationsWhenDue).not.toHaveBeenCalled();
    expect(listDuePushDeliveries).not.toHaveBeenCalled();
    expect(completePushDispatch).not.toHaveBeenCalled();
  });

  it("releases the SQL dispatch lease without advancing cursor when listDuePushDeliveries fails (AUD-REL-H3)", async () => {
    listDuePushDeliveries.mockRejectedValueOnce(new Error("transient failure"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await POST(makeRequest(VALID_TOKEN));
      expect(res.status).toBe(500);
      expect(completePushDispatch).toHaveBeenCalledWith(expect.any(String), false, null);
    } finally {
      error.mockRestore();
    }
  });

  it.each([400, 401, 403])(
    "retires subscriptions permanently on HTTP %i even without 404/410 expiry",
    async (statusCode) => {
      listDuePushDeliveries.mockResolvedValue(due([makeDelivery(4)]));
      sendTodoAlertPush.mockRejectedValue({ statusCode });
      const res = await POST(makeRequest(VALID_TOKEN));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        attempted: 1,
        sent: 0,
        failed: 0,
        retired: 1,
        skipped: 0,
      });
      expect(deactivateAlertSubscription).toHaveBeenCalledWith(4, 1);
    },
  );

  it("completes the batch cleanly when recording delivery or deactivation rejects", async () => {
    listDuePushDeliveries.mockResolvedValue(due([makeDelivery(1), makeDelivery(2)]));
    sendTodoAlertPush.mockImplementation(async (d: ReturnType<typeof makeDelivery>) => {
      if (d.AlertSubscriptionId === 2) throw { statusCode: 403 };
    });
    recordAlertSubscriptionDelivery.mockRejectedValueOnce(new Error("db hiccup"));
    deactivateAlertSubscription.mockRejectedValueOnce(new Error("db hiccup"));

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await POST(makeRequest(VALID_TOKEN));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        attempted: 2,
        sent: 1,
        failed: 0,
        retired: 1,
        skipped: 0,
      });
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("starts each run after the page the last run stopped at, so failing rows cannot starve the rest", async () => {
    sendTodoAlertPush.mockRejectedValue({ statusCode: 503 });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      listDuePushDeliveries
        .mockResolvedValueOnce({
          deliveries: [makeDelivery(1)],
          skipped: 0,
          next: { todoAlertId: 10, alertSubscriptionId: 1 },
        })
        .mockResolvedValueOnce({ deliveries: [makeDelivery(2)], skipped: 0, next: null })
        .mockResolvedValueOnce(due([makeDelivery(1)]));

      for (let run = 0; run < 3; run++) {
        expect((await POST(makeRequest(VALID_TOKEN))).status).toBe(200);
      }

      expect(listDuePushDeliveries.mock.calls.map((call) => call[1])).toEqual([
        null,
        { todoAlertId: 10, alertSubscriptionId: 1 },
        null,
      ]);
    } finally {
      error.mockRestore();
    }
  });
});
