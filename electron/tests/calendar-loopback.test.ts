import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calendarCallbackListener,
  calendarSignInReply,
  loadCalendarTokenKey,
  pickCalendarPort,
} from "../calendar-loopback";
import type { Sealer } from "../licence/state-file";

const sealer = (available = true): Sealer => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain) => Buffer.from(`sealed:${plain}`, "utf8"),
  decryptString: (sealed) => {
    const text = sealed.toString("utf8");
    if (!text.startsWith("sealed:")) throw new Error("not sealed");
    return text.slice("sealed:".length);
  },
});

describe("calendar token key", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "calendar-key-"));
    file = path.join(dir, "calendar-key.bin");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("makes a 32-byte key once, keeps it sealed, and reads the same key back", () => {
    const first = loadCalendarTokenKey(file, sealer());
    expect(first).not.toBeNull();
    expect(Buffer.from(first!, "base64")).toHaveLength(32);
    expect(readFileSync(file, "utf8")).toBe(`sealed:${first}`);
    expect(loadCalendarTokenKey(file, sealer())).toBe(first);
  });

  it("gives no key and writes nothing when the system cannot seal it", () => {
    expect(loadCalendarTokenKey(file, sealer(false))).toBeNull();
    expect(() => readFileSync(file)).toThrow();
  });

  it("replaces a file it cannot read with a new key", () => {
    writeFileSync(file, "damaged");
    const key = loadCalendarTokenKey(file, sealer());
    expect(Buffer.from(key!, "base64")).toHaveLength(32);
    expect(loadCalendarTokenKey(file, sealer())).toBe(key);
  });
});

describe("calendar sign-in links", () => {
  const signIn = (
    redirect: string,
    origin = "https://accounts.google.com",
    extra: Record<string, string> = { state: "s" },
  ) => `${origin}/o/oauth2/v2/auth?${new URLSearchParams({ redirect_uri: redirect, ...extra })}`;

  it("knows a sign-in that comes back to our loopback address, its state and its host", () => {
    for (const host of ["127.0.0.1:5000", "localhost:5000"]) {
      expect(calendarSignInReply(signIn(`http://${host}/callback`), 5000)).toEqual({
        state: "s",
        host,
      });
    }
  });

  it("ignores other links, other ports, plain http pages and sign-ins without a state", () => {
    expect(calendarSignInReply("https://example.com/help", 5000)).toBeNull();
    expect(calendarSignInReply(signIn("http://127.0.0.1:5001/callback"), 5000)).toBeNull();
    expect(
      calendarSignInReply(signIn("http://127.0.0.1:5000/callback", "http://example.com"), 5000),
    ).toBeNull();
    expect(
      calendarSignInReply(signIn("http://127.0.0.1:5000/callback", undefined, {}), 5000),
    ).toBeNull();
    expect(
      calendarSignInReply(
        signIn("http://127.0.0.1:5000/callback", undefined, { state: "s".repeat(5000) }),
        5000,
      ),
    ).toBeNull();
    expect(
      calendarSignInReply(signIn("http://localhost.example.com:5000/callback"), 5000),
    ).toBeNull();
    expect(calendarSignInReply("not a link", 5000)).toBeNull();
  });
});

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };

function send(port: number, method: string, target: string, host = `127.0.0.1:${port}`) {
  return new Promise<Reply>((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: target, headers: { Host: host } },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = http.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

describe("calendar sign-in port", () => {
  it("is the usual one while that is free", async () => {
    const port = await freePort();
    expect(await pickCalendarPort(port)).toBe(port);
  });

  it("is another free one when a program holds the usual one, and a sign-in works there", async () => {
    const busy = http.createServer();
    await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
    const held = (busy.address() as { port: number }).port;
    const port = await pickCalendarPort(held);
    expect(port).not.toBe(held);

    const onCallback = vi.fn();
    const listener = calendarCallbackListener({ port, onCallback });
    const link = `https://accounts.google.com/auth?${new URLSearchParams({
      redirect_uri: `http://127.0.0.1:${port}/callback`,
      state: "s1",
    })}`;
    expect(await listener.watch(link)).toBe(true);
    expect((await send(port, "GET", "/callback?code=c1&state=s1")).status).toBe(200);
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("code=c1&state=s1");
    listener.close();
    await new Promise((resolve) => busy.close(resolve));
  });
});

describe("calendar sign-in port on ::1", () => {
  it("is another one when a program holds the usual one there, where localhost may lead", async (ctx) => {
    const busy = http.createServer();
    const held = await new Promise<number | null>((resolve) => {
      busy.once("error", () => resolve(null));
      busy.listen(0, "::1", () => resolve((busy.address() as { port: number }).port));
    });
    if (held === null) return ctx.skip();
    expect(await pickCalendarPort(held)).not.toBe(held);
    await new Promise((resolve) => busy.close(resolve));
  });
});

describe("calendar sign-in listener", () => {
  let port: number;
  let onCallback: ReturnType<typeof vi.fn<(query: string) => void>>;
  let listener: ReturnType<typeof calendarCallbackListener>;
  const start = (state = "s1", name = "127.0.0.1") =>
    listener.watch(
      `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${new URLSearchParams({
        redirect_uri: `http://${name}:${port}/callback`,
        state,
      })}`,
    );

  beforeEach(async () => {
    port = await freePort();
    onCallback = vi.fn();
    listener = calendarCallbackListener({ port, onCallback });
  });
  afterEach(() => listener.close());

  it("does not listen for links that are not a sign-in", async () => {
    await listener.watch("https://example.com/help");
    await expect(send(port, "GET", "/callback?code=a")).rejects.toThrow();
  });

  it("passes on only the code, state and error, answers plainly, then closes", async () => {
    await start();
    const reply = await send(port, "GET", "/callback?code=c1&state=s1&error=&extra=x");
    expect(reply.status).toBe(200);
    expect(reply.body).toContain("Go back to Modulus");
    expect(reply.body).not.toContain("<script");
    expect(reply.headers["cache-control"]).toBe("no-store");
    expect(reply.headers["content-security-policy"]).toBe("default-src 'none'");
    expect(reply.headers["referrer-policy"]).toBe("no-referrer");
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("code=c1&state=s1");
    await expect(send(port, "GET", "/callback?code=c2&state=s1")).rejects.toThrow();
  });

  it("refuses a reply without the sign-in's state, and keeps waiting for the real one", async () => {
    await start();
    expect((await send(port, "GET", "/callback?error=access_denied")).status).toBe(404);
    expect((await send(port, "GET", "/callback?code=a&state=s2")).status).toBe(404);
    expect((await send(port, "GET", "/callback?code=a&state=s1x")).status).toBe(404);
    expect(onCallback).not.toHaveBeenCalled();
    expect((await send(port, "GET", "/callback?error=access_denied&state=s1")).status).toBe(200);
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("state=s1&error=access_denied");
  });

  it("waits for the state of the latest sign-in", async () => {
    await start("first");
    await start("second");
    expect((await send(port, "GET", "/callback?code=a&state=first")).status).toBe(404);
    expect((await send(port, "GET", "/callback?code=b&state=second")).status).toBe(200);
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("code=b&state=second");
  });

  it("refuses other paths, other methods and other host names, and keeps waiting", async () => {
    await start();
    expect((await send(port, "GET", "/other?code=a&state=s1")).status).toBe(404);
    expect((await send(port, "POST", "/callback?code=a&state=s1")).status).toBe(404);
    expect((await send(port, "GET", "/callback?code=a&state=s1", `localhost:${port}`)).status).toBe(
      404,
    );
    expect((await send(port, "GET", "/callback?code=a&state=s1", "example.test")).status).toBe(404);
    expect(onCallback).not.toHaveBeenCalled();
    expect((await send(port, "GET", "/callback?code=a&state=s1")).status).toBe(200);
  });

  it("takes a reply sent to localhost when the sign-in named localhost, and only then", async () => {
    await start("s1", "localhost");
    expect((await send(port, "GET", "/callback?code=a&state=s1")).status).toBe(404);
    expect((await send(port, "GET", "/callback?code=a&state=s1", `localhost:${port}`)).status).toBe(
      200,
    );
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("code=a&state=s1");
  });

  it("drops a value too long to be a real reply", async () => {
    await start();
    await send(port, "GET", `/callback?code=${"a".repeat(5000)}&state=s1`);
    expect(onCallback).toHaveBeenCalledExactlyOnceWith("state=s1");
  });

  it("stops listening when no reply comes in time", async () => {
    listener = calendarCallbackListener({ port, onCallback, waitMs: 20 });
    await start();
    await new Promise((resolve) => setTimeout(resolve, 80));
    await expect(send(port, "GET", "/callback?code=a&state=s1")).rejects.toThrow();
  });

  it("reports a port already in use instead of failing", async () => {
    const busy = http.createServer().listen(port, "127.0.0.1");
    await new Promise((resolve) => busy.once("listening", resolve));
    const onError = vi.fn();
    listener = calendarCallbackListener({ port, onCallback, onError });
    await expect(start()).resolves.toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    await new Promise((resolve) => busy.close(resolve));
  });
});
