import http from "http";
import { DESKTOP_TOKEN_HEADER } from "./next-bootstrap";

/** Fixed, so a link keeps its address over restarts; the app's own server takes a new port each time. */
export const CALENDAR_FEED_PORT = 47614;
const FEED_PATH = /^\/api\/calendar-feed\/[A-Za-z0-9_-]{43}$/;
const READ_TIMEOUT_MS = 30_000;
const PASSED_BACK = [
  "cache-control",
  "content-disposition",
  "content-type",
  "referrer-policy",
  "retry-after",
  "x-content-type-options",
] as const;

export type CalendarFeedServer = { port: number; close(): void };

function refuse(res: http.ServerResponse, status: number): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res
    .writeHead(status, {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      ...(status === 503 ? { "Retry-After": "60" } : {}),
    })
    .end(status === 503 ? "Not available" : "Not found");
}

/**
 * Lets calendar apps on this PC read project calendar links (ADR-0091). The app's own server
 * refuses every request without the per-launch token, so this listens on 127.0.0.1 and passes on
 * nothing but a read of one link's path: no query, no cookie and no other header of the caller's.
 * The link's secret is checked by the app's server, as it is in the web edition.
 * Resolves null when the port is taken, so the app offers no link.
 */
export function startCalendarFeed(opts: {
  desktopToken: string;
  /** The app's own server now; null while it is not running. */
  serverUrl: () => string | null;
  port?: number;
  onError?: (err: Error) => void;
}): Promise<CalendarFeedServer | null> {
  let port = opts.port ?? CALENDAR_FEED_PORT;

  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const path = req.url ?? "";
    if (
      (req.method !== "GET" && req.method !== "HEAD") ||
      req.headers.host !== `127.0.0.1:${port}` ||
      !FEED_PATH.test(path)
    ) {
      refuse(res, 404);
      return;
    }
    const base = opts.serverUrl();
    if (!base) {
      refuse(res, 503);
      return;
    }
    const inner = http.request(
      `${base}${path}`,
      {
        method: req.method,
        headers: { [DESKTOP_TOKEN_HEADER]: opts.desktopToken },
        timeout: READ_TIMEOUT_MS,
      },
      (answer) => {
        const headers: Record<string, string | string[]> = {};
        for (const name of PASSED_BACK) {
          const value = answer.headers[name];
          if (value !== undefined) headers[name] = value;
        }
        res.writeHead(answer.statusCode ?? 503, headers);
        answer.on("error", () => res.destroy());
        answer.pipe(res);
      },
    );
    inner.on("timeout", () => inner.destroy(new Error("timed out")));
    inner.on("error", () => refuse(res, 503));
    res.on("close", () => inner.destroy());
    inner.end();
  };

  return new Promise((resolve) => {
    const server = http.createServer(handle);
    server.once("error", (err) => {
      opts.onError?.(err);
      resolve(null);
    });
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      if (address && typeof address !== "string") port = address.port;
      server.on("error", (err) => opts.onError?.(err));
      resolve({
        port,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}
