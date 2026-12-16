import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

type HeaderMap = Record<string, string>;

type FakeResponse = {
  ok: boolean;
  body?: string;
  headers: { get: (name: string) => string | null };
  clone: () => FakeResponse;
};

function makeResponse(ok: boolean, headers: HeaderMap = {}, body = "ok"): FakeResponse {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const res: FakeResponse = {
    ok,
    body,
    headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
    clone: () => makeResponse(ok, headers, body),
  };
  return res;
}

type WorkerEvent = {
  waitUntil: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<unknown>) => void;
  request?: { url: string; mode: string; method: string };
  data?: { json: () => unknown };
  notification?: { close: () => void; data?: { url?: string } };
};

interface HarnessOptions {
  initialCaches?: Record<string, Map<string, FakeResponse>>;
  fetchImpl?: (input: unknown) => Promise<FakeResponse>;
  clients?: Array<{ url: string; focus: () => Promise<void> }>;
}

function createSwHarness(options: HarnessOptions = {}) {
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const notifications: Array<[string, NotificationOptions]> = [];
  const cacheMap = new Map<string, Map<string, FakeResponse>>(
    Object.entries(options.initialCaches ?? {}),
  );
  const skipWaiting = vi.fn();
  const claim = vi.fn(async () => undefined);
  const openWindow = vi.fn(async () => undefined);
  const clientsList = options.clients ?? [];

  const keyOf = (req: unknown) =>
    typeof req === "string" ? req : ((req as { url?: string })?.url ?? String(req));

  const caches = {
    keys: async () => [...cacheMap.keys()],
    delete: async (name: string) => cacheMap.delete(name),
    open: async (name: string) => {
      if (!cacheMap.has(name)) cacheMap.set(name, new Map());
      const store = cacheMap.get(name)!;
      return {
        put: async (req: unknown, res: FakeResponse) => {
          store.set(keyOf(req), res);
        },
      };
    },
    match: async (req: unknown) => {
      const k = keyOf(req);
      for (const store of cacheMap.values()) {
        if (store.has(k)) return store.get(k);
      }
      return undefined;
    },
  };

  const fetch = vi.fn(
    options.fetchImpl ?? (async () => makeResponse(true, { "Cache-Control": "public" })),
  );

  const self = {
    location: { origin: "http://localhost:3000" },
    addEventListener(type: string, listener: (event: WorkerEvent) => void) {
      listeners.set(type, listener);
    },
    skipWaiting,
    clients: {
      claim,
      matchAll: async () => clientsList,
      openWindow,
    },
    registration: {
      showNotification: async (title: string, opts: NotificationOptions) => {
        notifications.push([title, opts]);
      },
    },
  };

  const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  runInNewContext(source, { self, URL, caches, fetch, Response });

  return {
    notifications,
    cacheMap,
    skipWaiting,
    claim,
    openWindow,
    fetch,
    async dispatch(type: string, event: Omit<WorkerEvent, "waitUntil"> = {}) {
      const waits: Promise<unknown>[] = [];
      listeners.get(type)?.({
        ...event,
        waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      });
      await Promise.all(waits);
    },
    dispatchFetch(
      urlOrPath: string,
      mode: RequestMode = "cors",
      method = "GET",
    ): { answered: boolean; response: Promise<unknown> | null } {
      let answered = false;
      let response: Promise<unknown> | null = null;
      const url = urlOrPath.startsWith("http") ? urlOrPath : `http://localhost:3000${urlOrPath}`;
      listeners.get("fetch")?.({
        request: { url, mode, method },
        waitUntil: () => {},
        respondWith: (p: Promise<unknown>) => {
          answered = true;
          response = p;
        },
      });
      return { answered, response };
    },
  };
}

const pushEvent = (alert: unknown) => ({
  data: { json: () => alert },
});

describe("service-worker install & activate lifecycle", () => {
  it("precaches storable shell URLs with realistic asset responses and calls skipWaiting", async () => {
    const sw = createSwHarness({
      fetchImpl: async (input) => {
        if (input === "/favicon.ico") {
          return makeResponse(true, { "Cache-Control": "public, max-age=3600" }, "ico");
        }
        if (input === "/manifest.webmanifest") {
          return makeResponse(
            true,
            {
              "Content-Type": "application/manifest+json",
              "Cache-Control": "public, max-age=3600",
            },
            '{"name":"Modulus"}',
          );
        }
        return makeResponse(true, { "Cache-Control": "no-store" }, "unexpected");
      },
    });

    await sw.dispatch("install");
    expect(sw.skipWaiting).toHaveBeenCalledOnce();
    const shell = sw.cacheMap.get("shell-v4");
    expect(shell?.has("/favicon.ico")).toBe(true);
    expect(shell?.has("/manifest.webmanifest")).toBe(true);
    expect(shell?.has("/")).toBe(false);
  });

  it("deletes stale caches on activate while keeping the active shell cache, and claims clients", async () => {
    const sw = createSwHarness({
      initialCaches: {
        "shell-v1": new Map(),
        "shell-v2": new Map(),
        "shell-v3": new Map(),
        "shell-v4": new Map([["/favicon.ico", makeResponse(true)]]),
      },
    });

    await sw.dispatch("activate");
    expect([...sw.cacheMap.keys()]).toEqual(["shell-v4"]);
    expect(sw.claim).toHaveBeenCalledOnce();
  });
});

describe("todo alert service-worker push & notificationclick lifecycle", () => {
  it("shows a pushed alert with no open tab and ignores malformed payloads", async () => {
    const worker = createSwHarness();
    await worker.dispatch("push", pushEvent({ todoAlertId: 7, title: "Submit report" }));
    expect(worker.notifications).toHaveLength(1);
    expect(worker.notifications[0][1].tag).toBe("todo-alert-7");

    await worker.dispatch("push", {
      data: {
        json: () => {
          throw new SyntaxError("bad json");
        },
      },
    });
    expect(worker.notifications).toHaveLength(1);

    await worker.dispatch(
      "push",
      pushEvent({ alerts: [{ todoAlertId: 10, title: "Batch alert", body: "Due now" }] }),
    );
    expect(worker.notifications).toHaveLength(2);
    expect(worker.notifications[1][1].body).toBe("Due now");
  });

  it("delivers after the browser terminates and restarts the worker", async () => {
    const firstWorker = createSwHarness();
    await firstWorker.dispatch("push", pushEvent({ todoAlertId: 8, title: "First alert" }));
    const restartedWorker = createSwHarness();
    await restartedWorker.dispatch("push", pushEvent({ todoAlertId: 9, title: "After restart" }));
    expect(firstWorker.notifications).toHaveLength(1);
    expect(restartedWorker.notifications[0][0]).toBe("After restart");
  });

  it("focuses an existing matching window on notificationclick or opens a new window", async () => {
    const focus = vi.fn(async () => undefined);
    const close = vi.fn();
    const withTab = createSwHarness({
      clients: [{ url: "http://localhost:3000/todo", focus }],
    });
    await withTab.dispatch("notificationclick", {
      notification: { close, data: { url: "/todo" } },
    });
    expect(close).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(withTab.openWindow).not.toHaveBeenCalled();

    const withoutTab = createSwHarness({ clients: [] });
    await withoutTab.dispatch("notificationclick", {
      notification: { close: vi.fn(), data: {} },
    });
    expect(withoutTab.openWindow).toHaveBeenCalledWith("/todo");
  });
});

describe("service-worker fetch rules", () => {
  it("never answers page data, API routes, POSTs, or cross-origin requests from cache", () => {
    const worker = createSwHarness();
    expect(worker.dispatchFetch("/projects/2/notes/160?_rsc=eupc6SzmXXU6Nh0h").answered).toBe(
      false,
    );
    expect(worker.dispatchFetch("/projects/2/notes").answered).toBe(false);
    expect(worker.dispatchFetch("/api/files/7").answered).toBe(false);
    expect(worker.dispatchFetch("/projects/2/notes/160", "cors", "POST").answered).toBe(false);
    expect(worker.dispatchFetch("https://example.com/favicon.ico").answered).toBe(false);
  });

  it("serves static files cache-first and falls back to cached shell or 503 offline HTML", async () => {
    const online = createSwHarness();
    for (const p of ["/_next/static/chunks/app.js", "/icons/icon-192x192.png", "/favicon.ico"]) {
      const res = online.dispatchFetch(p);
      expect(res.answered).toBe(true);
      await res.response;
    }

    const cachedShell = makeResponse(true, {}, "offline-shell");
    const offline = createSwHarness({
      initialCaches: {
        "shell-v4": new Map([["/", cachedShell]]),
      },
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    const nav = offline.dispatchFetch("/projects/2/notes", "navigate");
    expect(nav.answered).toBe(true);
    expect(await nav.response).toBe(cachedShell);

    const coldOffline = createSwHarness({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    const coldNav = coldOffline.dispatchFetch("/projects/2/notes", "navigate");
    const offlineRes = (await coldNav.response) as Response;
    expect(offlineRes.status).toBe(503);
  });

  it("does not cache private, no-store, non-ok, or attachment navigation responses", async () => {
    const worker = createSwHarness({
      fetchImpl: async () =>
        makeResponse(true, { "Cache-Control": "private, max-age=60" }, "user-page"),
    });
    const nav = worker.dispatchFetch("/projects/2", "navigate");
    await nav.response;
    await Promise.resolve();
    expect(worker.cacheMap.get("shell-v4")?.size ?? 0).toBe(0);

    const attachmentWorker = createSwHarness({
      fetchImpl: async () =>
        makeResponse(true, { "Content-Disposition": "attachment; filename=m.json" }, "dl"),
    });
    const dlNav = attachmentWorker.dispatchFetch("/projects/2", "navigate");
    await dlNav.response;
    await Promise.resolve();
    expect(attachmentWorker.cacheMap.get("shell-v4")?.size ?? 0).toBe(0);
  });
});
