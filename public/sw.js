// Service Worker — PWA offline shell + event-driven todo alerts.
//
// Lifecycle:
//   install   → precache the app shell (navigation skeleton + static assets)
//               so the application loads from cache when the network is absent,
//               then skipWaiting() so the new worker activates immediately.
//   activate  → delete stale caches from previous versions, then claim all
//               clients so the fresh worker controls existing tabs.
//   fetch     → navigation requests: network-first with cache fallback so users
//               always see fresh data when online; cached skeleton when offline.
//               A page is kept only when the server allows it: nothing marked
//               no-store or private, and no download, is ever stored, so one
//               user's signed-in pages are never served to the next.
//               Static assets (an allowlist): cache-first. Everything else,
//               above all the page data Next fetches on refresh and on
//               client-side navigation (`?_rsc=`), goes to the network
//               untouched: a cached copy would show the data from before a save.
//   push      → wake this worker for each due alert and show an OS notification.
//               Browsers may stop an idle worker at any time; each push event
//               is independent and handled by a fresh instance.
//   notificationclick → open or focus /todo.

// ── Cache versioning ──────────────────────────────────────────────────────────
//
// Bump CACHE_VERSION on every deploy that changes the app-shell skeleton or
// precache list.  The activate handler deletes all caches whose name does not
// match SHELL_CACHE, so old entries are cleaned up automatically.
//
// Bump policy:
//   • Content-hashed JS/CSS never need a bump (new filenames bust themselves).
//   • Bump when / (the nav skeleton) or /favicon.ico changes visually.
//   • Bump when adding or removing a URL from PRECACHE_URLS.
//   • Use a short date stamp or incrementing integer, e.g. "v2", "v3", "2026-10".
//   • After bumping, `skipWaiting()` in the install handler activates the new
//     worker immediately; existing tabs call `clients.claim()` and switch over.
const CACHE_VERSION = "v4";
const SHELL_CACHE = `shell-${CACHE_VERSION}`;

// App-shell assets to precache.  Next.js content-hashes JS/CSS filenames so
// stale entries are never served for those; navigation requests fall back to
// a cached page when storable or to an offline HTML response so offline
// navigation never resolves to undefined.
const PRECACHE_URLS = ["/favicon.ico", "/manifest.webmanifest"];

const OFFLINE_HTML =
  "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
  "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
  "<title>Offline — Modulus</title>" +
  "<style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;" +
  "display:grid;place-items:center;background:#f8fafc;color:#0f172a;padding:1.5rem}" +
  "main{max-width:26rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}" +
  "p{margin:0 0 1.25rem;color:#475569;line-height:1.5}" +
  "button{padding:.5rem 1rem;border-radius:.375rem;border:1px solid #cbd5e1;" +
  "background:#fff;color:#0f172a;cursor:pointer;font:inherit}</style></head>" +
  "<body><main><h1>You are offline</h1>" +
  "<p>Modulus could not reach the server. Check your connection and try again.</p>" +
  "<form method=\"get\"><button type=\"submit\">Try again</button></form>" +
  "</main></body></html>";

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    statusText: "Service Unavailable",
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

// ─── Install ─────────────────────────────────────────────────────────────────

async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.allSettled(
    PRECACHE_URLS.map(async (url) => {
      const response = await fetch(url);
      if (isStorable(response)) await cache.put(url, response);
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

// ─── Activate ────────────────────────────────────────────────────────────────

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// ─── Fetch ───────────────────────────────────────────────────────────────────

// Files that only change with a deploy: content-hashed build output and the
// public icons. Nothing that carries data is listed here.
const STATIC_PREFIXES = ["/_next/static/", "/icons/", "/brand/"];
const STATIC_FILES = new Set(["/favicon.ico", "/manifest.webmanifest", "/robots.txt"]);

function isStaticAsset(url) {
  return (
    STATIC_FILES.has(url.pathname) ||
    STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  );
}

// A response the server marked no-store or private, or a download, belongs to one
// signed-in user and is never kept.
function isStorable(response) {
  if (!response || !response.ok) return false;
  const header = (name) => (response.headers && response.headers.get(name)) || "";
  if (/\b(?:no-store|private)\b/i.test(header("Cache-Control"))) return false;
  return !/^\s*attachment/i.test(header("Content-Disposition"));
}

function keepInCache(request, response) {
  if (isStorable(response)) {
    const clone = response.clone();
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.put(request, clone))
      .catch(() => undefined);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Navigation requests (HTML): network-first, fall back to cached page or synthesized offline HTML.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => keepInCache(request, response))
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match("/"))
            .then((cached) => cached || offlineResponse()),
        ),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request)
            .then((response) => keepInCache(request, response))
            .catch(() => new Response("", { status: 503, headers: { "Cache-Control": "no-store" } })),
      ),
    );
  }
});

// ─── Push ─────────────────────────────────────────────────────────────────────

function readPushPayload(event) {
  if (!event.data) return null;
  try {
    return event.data.json();
  } catch {
    return null;
  }
}

function alertsFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.alerts)) return payload.alerts;
  if (payload && payload.todoAlertId != null) return [payload];
  return [];
}

async function showAlerts(alerts) {
  await Promise.all(
    alerts
      .filter((alert) => alert && alert.todoAlertId != null && alert.title)
      .map((alert) =>
        self.registration.showNotification(alert.title, {
          body: alert.body || "Your to-do alert is due. Click to open.",
          icon: "/favicon.ico",
          // A stable tag makes a retried push replace the same notification.
          tag: `todo-alert-${alert.todoAlertId}`,
          requireInteraction: false,
          data: { url: "/todo", todoAlertId: alert.todoAlertId },
        }),
      ),
  );
}

self.addEventListener("push", (event) => {
  // waitUntil keeps this one event alive until its notification is shown. A
  // later push gets a new worker instance, which is the supported lifecycle.
  event.waitUntil(showAlerts(alertsFromPayload(readPushPayload(event))));
});

// ─── Notification click ───────────────────────────────────────────────────────

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/todo";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url.includes(url) && "focus" in client) return client.focus();
        }
        return self.clients.openWindow(url);
      }),
  );
});
