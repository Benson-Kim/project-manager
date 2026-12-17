import { EventEmitter } from "events";
import fs from "fs";
import http from "http";
import net from "net";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOOT_NONCE_HEADER,
  BOOT_PROBE_HEADER,
  bootNextServer,
  DESKTOP_TOKEN_HEADER,
  isAllowedLoopbackHost,
  stripForwardingHeaders,
  timingSafeTokenEqual,
} from "../next-bootstrap";
import { NextServer, type UtilityProcessLike } from "../next-server";

class FakeUtilityProcess extends EventEmitter implements UtilityProcessLike {
  pid: number | undefined = 4242;
  stdout = new EventEmitter() as unknown as NodeJS.ReadableStream;
  stderr = new EventEmitter() as unknown as NodeJS.ReadableStream;
  killed = false;

  kill(): boolean {
    this.killed = true;
    this.pid = undefined;
    queueMicrotask(() => this.emit("exit", 0));
    return true;
  }
}

const silentLog = {
  file: "test.log",
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const serversToClose: http.Server[] = [];
const dirsToClean: string[] = [];

afterEach(async () => {
  while (serversToClose.length > 0) {
    const s = serversToClose.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
  while (dirsToClean.length > 0) {
    fs.rmSync(dirsToClean.pop()!, { recursive: true, force: true });
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("next-bootstrap HTTP & upgrade guards", () => {
  it("validates desktop tokens and exact loopback host", () => {
    expect(timingSafeTokenEqual("abc", "abc")).toBe(true);
    expect(timingSafeTokenEqual("abc", "abd")).toBe(false);
    expect(timingSafeTokenEqual("ab", "abc")).toBe(false);
    expect(timingSafeTokenEqual(undefined, "abc")).toBe(false);

    expect(isAllowedLoopbackHost("127.0.0.1:4567", 4567)).toBe(true);
    expect(isAllowedLoopbackHost("localhost:4567", 4567)).toBe(false);
    expect(isAllowedLoopbackHost("127.0.0.1:9999", 4567)).toBe(false);
    expect(isAllowedLoopbackHost(undefined, 4567)).toBe(false);
  });

  it("strips X-Forwarded-*, Forwarded, and X-Real-IP headers", () => {
    const hdrs: Record<string, string> = {
      host: "127.0.0.1:4567",
      "x-forwarded-for": "1.2.3.4",
      "X-Forwarded-Proto": "https",
      "x-forwarded-host": "evil.example",
      forwarded: "for=1.2.3.4",
      "x-real-ip": "1.2.3.4",
      "content-type": "application/json",
    };
    stripForwardingHeaders(hdrs);
    expect(hdrs).toEqual({
      host: "127.0.0.1:4567",
      "content-type": "application/json",
    });
  });

  it("binds 127.0.0.1:0, reports port, and enforces Host + desktop token across HTTP and upgrade", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-boot-"));
    dirsToClean.push(dir);
    const serverFile = path.join(dir, "server.js");
    fs.writeFileSync(
      serverFile,
      `const http = require("http");
       const srv = http.createServer((req, res) => {
         res.writeHead(200, { "Content-Type": "text/plain" });
         res.end("ok:" + req.url);
       });
       srv.on("upgrade", (_req, socket) => {
         socket.write("HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n");
         socket.end();
       });
       srv.listen(parseInt(process.env.PORT, 10), process.env.HOSTNAME);`,
    );

    const posted: Array<{ port: number }> = [];
    const savedCwd = process.cwd();
    const { port, server } = await bootNextServer({
      standaloneDir: dir,
      serverPath: serverFile,
      desktopToken: "secret-desktop-token",
      bootNonce: "boot-nonce-123",
      postMessage: (m) => posted.push(m),
    });
    process.chdir(savedCwd);
    serversToClose.push(server);

    expect(port).toBeGreaterThan(0);
    expect(posted).toEqual([{ port }]);
    expect(process.env.AUTH_URL).toBe(`http://127.0.0.1:${port}`);

    // Unauthenticated request on /api/files -> 403
    const noToken = await fetch(`http://127.0.0.1:${port}/api/files/1`);
    expect(noToken.status).toBe(403);
    expect(noToken.headers.get(BOOT_NONCE_HEADER)).toBeNull();

    // Wrong Host header via net socket -> 403
    const badHost = await new Promise<string>((resolve) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        sock.write(
          `GET /login HTTP/1.1\r\nHost: evil.local:${port}\r\n${DESKTOP_TOKEN_HEADER}: secret-desktop-token\r\nConnection: close\r\n\r\n`,
        );
      });
      let buf = "";
      sock.on("data", (d) => {
        buf += d.toString("utf8");
      });
      sock.on("end", () => resolve(buf));
    });
    expect(badHost).toContain("403 Forbidden");

    // Wrong upgrade token -> 403
    const badUpgrade = await new Promise<string>((resolve) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        sock.write(
          `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
        );
      });
      let buf = "";
      sock.on("data", (d) => {
        buf += d.toString("utf8");
      });
      sock.on("end", () => resolve(buf));
    });
    expect(badUpgrade).toContain("403 Forbidden");

    // Valid token + boot probe -> 200 + boot nonce
    const ok = await fetch(`http://127.0.0.1:${port}/login`, {
      headers: {
        [DESKTOP_TOKEN_HEADER]: "secret-desktop-token",
        [BOOT_PROBE_HEADER]: "1",
      },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get(BOOT_NONCE_HEADER)).toBe("boot-nonce-123");
    expect(await ok.text()).toBe("ok:/login");
  });
});

describe("NextServer (utilityProcess adapter)", () => {
  it("forks with stdio ['ignore', 'pipe', 'pipe'], verifies integrity, waits for { port } + nonce, and kills cleanly", async () => {
    const fakeProc = new FakeUtilityProcess();
    let capturedOpts: Record<string, unknown> | undefined;
    let verifiedCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const hdrs = init?.headers as Record<string, string>;
        const bootNonce = (capturedOpts?.env as Record<string, string>).PM_BOOT_NONCE;
        expect(hdrs[DESKTOP_TOKEN_HEADER]).toBe("tok-256");
        expect(hdrs[BOOT_PROBE_HEADER]).toBe("1");
        return new Response("ok", {
          status: 200,
          headers: { [BOOT_NONCE_HEADER]: bootNonce },
        });
      }),
    );

    const server = new NextServer({
      standaloneDir: "C:\\App\\resources\\standalone",
      bootstrapPath: "C:\\App\\resources\\app.asar\\next-bootstrap.js",
      desktopToken: "tok-256",
      db: {
        host: "127.0.0.1",
        port: 14330,
        database: "ProjectManager",
        user: "pm_web",
        password: "p",
      },
      authSecret: "secret",
      verifyIntegrity: () => {
        verifiedCount += 1;
      },
      fork: (_modulePath, _args, options) => {
        capturedOpts = options as unknown as Record<string, unknown>;
        queueMicrotask(() => fakeProc.emit("message", { port: 49152 }));
        return fakeProc;
      },
      log: silentLog,
    });

    expect(server.runningUrl).toBeNull();
    const url = await server.start();
    expect(url).toBe("http://127.0.0.1:49152");
    expect(server.runningUrl).toBe(url);
    expect(verifiedCount).toBe(1);
    expect(capturedOpts?.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect((capturedOpts?.env as Record<string, string>).PM_DESKTOP_TOKEN).toBe("tok-256");
    expect((capturedOpts?.env as Record<string, string>).PM_LICENCE_USER_KEY).toBe("");

    await server.stopAndWait();
    expect(fakeProc.killed).toBe(true);
    expect(server.runningUrl).toBeNull();
  });

  it("refuses startup when child process exits before reporting a port", async () => {
    const fakeProc = new FakeUtilityProcess();
    const server = new NextServer({
      standaloneDir: "C:\\App\\resources\\standalone",
      db: {
        host: "127.0.0.1",
        port: 14330,
        database: "ProjectManager",
        user: "pm_web",
        password: "p",
      },
      authSecret: "secret",
      fork: () => {
        queueMicrotask(() => fakeProc.emit("exit", 1));
        return fakeProc;
      },
      log: silentLog,
    });

    await expect(server.start()).rejects.toThrow(/stopped while starting/i);
  });
});
