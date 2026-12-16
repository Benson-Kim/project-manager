import { timingSafeEqual } from "crypto";
import http from "http";
import { createRequire } from "module";
import path from "path";

export const DESKTOP_TOKEN_HEADER = "x-modulus-desktop-token";
export const BOOT_NONCE_HEADER = "x-modulus-boot-nonce";
export const BOOT_PROBE_HEADER = "x-modulus-boot-probe";

export function timingSafeTokenEqual(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isAllowedLoopbackHost(host: string | undefined, port: number): boolean {
  return typeof host === "string" && host === `127.0.0.1:${port}`;
}

function singleHeader(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Loopback desktop server receives direct connections only; strip any
 * client-supplied proxy forwarding headers before Next inspects them.
 */
export function stripForwardingHeaders(headers: http.IncomingHttpHeaders): void {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower.startsWith("x-forwarded-") || lower === "forwarded" || lower === "x-real-ip") {
      delete headers[key];
    }
  }
}

export interface BootNextServerOptions {
  standaloneDir?: string;
  desktopToken?: string;
  bootNonce?: string;
  postMessage?: (message: { port: number }) => void;
  serverPath?: string;
}

type UpgradeListener = (
  req: http.IncomingMessage,
  socket: import("stream").Duplex,
  head: Buffer,
) => void;

/**
 * Boots the packaged Next.js standalone server bound directly to 127.0.0.1:0
 * inside the Electron utility process, rejecting requests without the exact
 * loopback Host and per-launch desktop token before Next handles them.
 */
export async function bootNextServer(opts: BootNextServerOptions = {}): Promise<{
  port: number;
  server: http.Server;
}> {
  const standaloneDir = opts.standaloneDir ?? process.env.PM_STANDALONE_DIR ?? "";
  const desktopToken = opts.desktopToken ?? process.env.PM_DESKTOP_TOKEN ?? "";
  const bootNonce = opts.bootNonce ?? process.env.PM_BOOT_NONCE ?? "";
  delete process.env.PM_STANDALONE_DIR;
  delete process.env.PM_DESKTOP_TOKEN;
  delete process.env.PM_BOOT_NONCE;

  if (!standaloneDir) throw new Error("Missing standalone server directory.");
  if (!desktopToken) throw new Error("Missing desktop server token.");

  const boundServer = http.createServer();
  await new Promise<void>((resolve, reject) => {
    boundServer.once("error", reject);
    boundServer.listen(0, "127.0.0.1", () => {
      boundServer.off("error", reject);
      resolve();
    });
  });

  const addr = boundServer.address();
  if (!addr || typeof addr === "string" || addr.port <= 0) {
    boundServer.close();
    throw new Error("Could not determine bound Next.js server port.");
  }
  const port = addr.port;
  process.env.HOSTNAME = "127.0.0.1";
  process.env.PORT = String(port);
  process.env.AUTH_URL = `http://127.0.0.1:${port}`;

  let nextRequestHandler: http.RequestListener | null = null;
  const upgradeHandlers: UpgradeListener[] = [];

  boundServer.on("request", (req, res) => {
    if (
      !isAllowedLoopbackHost(req.headers.host, port) ||
      !timingSafeTokenEqual(singleHeader(req.headers[DESKTOP_TOKEN_HEADER]), desktopToken)
    ) {
      res.writeHead(403, { "Content-Type": "text/plain", Connection: "close" });
      res.end("Forbidden");
      return;
    }

    const pathOnly = (req.url ?? "/").split("?")[0];
    if (
      bootNonce &&
      (singleHeader(req.headers[BOOT_PROBE_HEADER]) === "1" || pathOnly === "/login")
    ) {
      res.setHeader(BOOT_NONCE_HEADER, bootNonce);
    }

    if (!nextRequestHandler) {
      res.writeHead(503, { "Content-Type": "text/plain", Connection: "close" });
      res.end("Starting");
      return;
    }
    stripForwardingHeaders(req.headers);
    nextRequestHandler(req, res);
  });

  const origOn = boundServer.on.bind(boundServer);
  const origAddListener = boundServer.addListener.bind(boundServer);
  const origListen = boundServer.listen.bind(boundServer);

  origOn("upgrade", (req, socket, head) => {
    if (
      !isAllowedLoopbackHost(req.headers.host, port) ||
      !timingSafeTokenEqual(singleHeader(req.headers[DESKTOP_TOKEN_HEADER]), desktopToken)
    ) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (upgradeHandlers.length === 0) {
      socket.write("HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    stripForwardingHeaders(req.headers);
    for (const handler of upgradeHandlers) handler(req, socket, head);
  });

  const captureListeners =
    (base: (event: string | symbol, listener: (...args: unknown[]) => void) => http.Server) =>
    (event: string | symbol, listener: (...args: unknown[]) => void) => {
      if (event === "upgrade") {
        upgradeHandlers.push(listener as UpgradeListener);
        return boundServer;
      }
      if (event === "request") {
        nextRequestHandler = listener as http.RequestListener;
        return boundServer;
      }
      return base(event, listener);
    };

  boundServer.on = captureListeners(origOn as never) as typeof boundServer.on;
  boundServer.addListener = captureListeners(
    origAddListener as never,
  ) as typeof boundServer.addListener;
  boundServer.listen = ((...args: unknown[]) => {
    boundServer.listen = origListen;
    const cb = args.find((a) => typeof a === "function") as (() => void) | undefined;
    queueMicrotask(() => {
      cb?.();
      boundServer.emit("listening");
    });
    return boundServer;
  }) as typeof boundServer.listen;

  const post =
    opts.postMessage ??
    ((msg: { port: number }) =>
      (
        process as NodeJS.Process & { parentPort?: { postMessage(m: unknown): void } }
      ).parentPort?.postMessage(msg));
  post({ port });

  const serverPath = opts.serverPath ?? path.join(standaloneDir, "server.js");
  const origCreateServer = http.createServer;
  let captured = false;
  http.createServer = ((
    optionsOrListener?: http.ServerOptions | http.RequestListener,
    maybeListener?: http.RequestListener,
  ) => {
    http.createServer = origCreateServer;
    captured = true;
    const listener = typeof optionsOrListener === "function" ? optionsOrListener : maybeListener;
    if (typeof listener === "function") nextRequestHandler = listener;
    return boundServer;
  }) as typeof http.createServer;

  try {
    process.chdir(standaloneDir);
    createRequire(serverPath)(serverPath);
  } finally {
    if (!captured) http.createServer = origCreateServer;
  }

  return { port, server: boundServer };
}

const isParentPortWorker = Boolean(
  (process as NodeJS.Process & { parentPort?: unknown }).parentPort,
);

if (require.main === module && !process.env.VITEST && isParentPortWorker) {
  void bootNextServer().catch((err) => {
    console.error("[next-bootstrap] fatal", err);
    process.exit(1);
  });
}
