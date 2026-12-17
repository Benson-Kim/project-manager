import http from "http";
import type { AddressInfo } from "net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCalendarFeed, type CalendarFeedServer } from "../calendar-feed";

const LINK = `/api/calendar-feed/${"a".repeat(43)}`;

type Answer = { status: number; body: string; headers: http.IncomingHttpHeaders };

function ask(port: number, path: string, options: http.RequestOptions = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, agent: false, ...options }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => (body += chunk.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("project calendar links on the desktop", () => {
  let inner: http.Server;
  let innerUrl: string | null;
  let feed: CalendarFeedServer;
  const seen = vi.fn();

  beforeEach(async () => {
    seen.mockReset();
    inner = http.createServer((req, res) => {
      seen({ method: req.method, url: req.url, headers: req.headers });
      res.writeHead(200, {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": "session=secret",
      });
      res.end("BEGIN:VCALENDAR");
    });
    await new Promise<void>((done) => inner.listen(0, "127.0.0.1", done));
    innerUrl = `http://127.0.0.1:${(inner.address() as AddressInfo).port}`;
    feed = (await startCalendarFeed({
      desktopToken: "launch-token",
      serverUrl: () => innerUrl,
      port: 0,
    }))!;
  });
  afterEach(async () => {
    feed.close();
    inner.closeAllConnections();
    await new Promise((done) => inner.close(done));
  });

  it("reads a link through the app's server, without passing cookies either way", async () => {
    const answer = await ask(feed.port, LINK, {
      headers: { Cookie: "a=b", "X-Forwarded-For": "1.2.3.4" },
    });
    expect(answer.status).toBe(200);
    expect(answer.body).toBe("BEGIN:VCALENDAR");
    expect(answer.headers["content-type"]).toMatch(/^text\/calendar/);
    expect(answer.headers["set-cookie"]).toBeUndefined();
    const passed = seen.mock.calls[0]![0] as { url: string; headers: Record<string, string> };
    expect(passed.url).toBe(LINK);
    expect(passed.headers["x-modulus-desktop-token"]).toBe("launch-token");
    expect(passed.headers.cookie).toBeUndefined();
    expect(passed.headers["x-forwarded-for"]).toBeUndefined();
  });

  it.each([
    "/",
    "/login",
    "/api/calendar-feed/short",
    `${LINK}?next=/settings`,
    `${LINK}/../../due-alerts`,
    `${LINK}%2f..`,
    `http://127.0.0.1${LINK}`,
  ])("never passes on anything but a link (%s)", async (path) => {
    expect((await ask(feed.port, path)).status).toBe(404);
    expect(seen).not.toHaveBeenCalled();
  });

  it("refuses writes, and a page that reaches it under another name", async () => {
    expect((await ask(feed.port, LINK, { method: "POST" })).status).toBe(404);
    const other = await ask(feed.port, LINK, { headers: { Host: `evil.example:${feed.port}` } });
    expect(other.status).toBe(404);
    expect(seen).not.toHaveBeenCalled();
  });

  it("asks the calendar app to come back while the app's server is down", async () => {
    innerUrl = null;
    const stopped = await ask(feed.port, LINK);
    expect([stopped.status, stopped.headers["retry-after"]]).toEqual([503, "60"]);
    innerUrl = "http://127.0.0.1:1";
    expect((await ask(feed.port, LINK)).status).toBe(503);
  });

  it("gives null when another program holds the port", async () => {
    const onError = vi.fn();
    const second = await startCalendarFeed({
      desktopToken: "x",
      serverUrl: () => null,
      port: feed.port,
      onError,
    });
    expect(second).toBeNull();
    expect(onError).toHaveBeenCalledOnce();
  });
});
