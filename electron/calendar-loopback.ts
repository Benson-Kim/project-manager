import { randomBytes, timingSafeEqual } from "crypto";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import http from "http";
import type { Sealer } from "./licence/state-file";

export const CALENDAR_LOOPBACK_PORT = 47613;
export const SIGN_IN_WAIT_MS = 10 * 60_000;
const KEY_BYTES = 32;
const MAX_VALUE_LENGTH = 4096;
const LOOPBACK_NAMES = ["127.0.0.1", "localhost"];
const PASSED_ON = ["code", "state", "error"] as const;

const PAGE =
  '<!doctype html><meta charset="utf-8"><title>Modulus</title><p>Go back to Modulus. You can close this tab.</p>';
const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  Connection: "close",
};

function isSymlink(filePath: string): boolean {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

function readKey(filePath: string, sealer: Sealer): string | null {
  if (!existsSync(filePath)) return null;
  try {
    const key = sealer.decryptString(readFileSync(filePath));
    return Buffer.from(key, "base64").length === KEY_BYTES ? key : null;
  } catch {
    return null;
  }
}

/**
 * The key that encrypts this Windows user's calendar tokens, sealed by the OS in the profile.
 * Null when the OS cannot seal it, so the app says calendar sync is not set up.
 */
export function loadCalendarTokenKey(filePath: string, sealer: Sealer): string | null {
  if (!sealer.isEncryptionAvailable() || isSymlink(filePath)) return null;
  const existing = readKey(filePath, sealer);
  if (existing) return existing;
  const key = randomBytes(KEY_BYTES).toString("base64");
  const temp = `${filePath}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, sealer.encryptString(key), { flag: "wx" });
    renameSync(temp, filePath);
    return key;
  } catch {
    rmSync(temp, { force: true });
    return null;
  }
}

/** What the reply to a sign-in must carry: its state, sent to the host its redirect address names. */
export type ExpectedReply = { state: string; host: string };

/**
 * The reply to expect when an outside link is a calendar sign-in coming back to this PC, or null
 * when the link is not one. Google comes back to 127.0.0.1, Microsoft to localhost.
 */
export function calendarSignInReply(
  target: string,
  port = CALENDAR_LOOPBACK_PORT,
): ExpectedReply | null {
  try {
    const url = new URL(target);
    const state = url.searchParams.get("state");
    const redirect = url.searchParams.get("redirect_uri");
    const host = LOOPBACK_NAMES.map((name) => `${name}:${port}`).find(
      (candidate) => redirect === `http://${candidate}/callback`,
    );
    if (url.protocol !== "https:" || !host || !state || state.length > MAX_VALUE_LENGTH) {
      return null;
    }
    return { state, host };
  } catch {
    return null;
  }
}

function listenOnce(port: number, address = "127.0.0.1"): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once("error", reject);
    probe.listen(port, address, () => {
      const listening = probe.address();
      const bound = listening && typeof listening === "object" ? listening.port : port;
      probe.close(() => resolve(bound));
    });
  });
}

/** Browsers may try ::1 first for localhost, so a program listening there would get the reply. */
async function heldOnIpv6(port: number): Promise<boolean> {
  try {
    await listenOnce(port, "::1");
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EADDRINUSE";
  }
}

/**
 * The port for this run's calendar sign-ins: the usual one, or another free one when a program on
 * the PC holds it. Google takes any port on 127.0.0.1, and Microsoft any port on localhost.
 */
export async function pickCalendarPort(preferred = CALENDAR_LOOPBACK_PORT): Promise<number> {
  try {
    if (!(await heldOnIpv6(preferred))) return await listenOnce(preferred);
  } catch {
    // Held on 127.0.0.1: another one is picked below.
  }
  return listenOnce(0).catch(() => preferred);
}

function sameState(expected: string, returned: string | null): boolean {
  if (!returned) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(returned, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type CalendarCallbackListener = {
  /**
   * Opens the listener for one sign-in when the link starts one. Resolves once it listens, false
   * when it cannot, so the reply would have nowhere to come back to.
   */
  watch(target: string): Promise<boolean>;
  close(): void;
};

/**
 * Listens on 127.0.0.1 for the reply to the latest calendar sign-in, hands its code, state and
 * error on, then closes. A request without that sign-in's state is refused and the wait goes on,
 * so a stray request cannot cancel the sign-in. It also closes when no reply comes in time.
 */
export function calendarCallbackListener(opts: {
  onCallback: (query: string) => void;
  onError?: (err: Error) => void;
  port?: number;
  waitMs?: number;
}): CalendarCallbackListener {
  const port = opts.port ?? CALENDAR_LOOPBACK_PORT;
  let server: http.Server | null = null;
  let opening: Promise<boolean> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let expected: ExpectedReply | null = null;

  const close = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    expected = null;
    server?.close();
    server = null;
  };

  const reply = (req: http.IncomingMessage): string | null => {
    if (!expected || req.method !== "GET" || req.headers.host !== expected.host) return null;
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${expected.host}`);
    } catch {
      return null;
    }
    if (url.pathname !== "/callback" || !sameState(expected.state, url.searchParams.get("state"))) {
      return null;
    }
    const query = new URLSearchParams();
    for (const name of PASSED_ON) {
      const value = url.searchParams.get(name);
      if (value && value.length <= MAX_VALUE_LENGTH) query.set(name, value);
    }
    return query.toString();
  };

  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const query = reply(req);
    if (query === null) {
      res.writeHead(404, PAGE_HEADERS).end();
      return;
    }
    res.writeHead(200, PAGE_HEADERS).end(PAGE);
    close();
    opts.onCallback(query);
  };

  return {
    watch(target) {
      const signIn = calendarSignInReply(target, port);
      if (!signIn) return Promise.resolve(true);
      expected = signIn;
      if (timer) clearTimeout(timer);
      timer = setTimeout(close, opts.waitMs ?? SIGN_IN_WAIT_MS);
      timer.unref();
      if (server?.listening) return Promise.resolve(true);
      if (opening) return opening;
      const opened = http.createServer(handle);
      server = opened;
      opening = new Promise<boolean>((resolve) => {
        opened.once("listening", () => resolve(true));
        opened.once("error", (err) => {
          if (server === opened) close();
          opts.onError?.(err);
          resolve(false);
        });
        opened.listen(port, "127.0.0.1");
      }).finally(() => {
        opening = null;
      });
      return opening;
    },
    close,
  };
}
