import crypto from "crypto";
import path from "path";
import type { ForkOptions, UtilityProcess } from "electron";
import type { BackupStatusFiles } from "./backup-status";
import type { DbTarget } from "./db";
import type { Logger } from "./log";
import { BOOT_NONCE_HEADER, BOOT_PROBE_HEADER, DESKTOP_TOKEN_HEADER } from "./next-bootstrap";

export interface UtilityProcessLike {
  readonly pid?: number;
  readonly stdout: NodeJS.ReadableStream | null;
  readonly stderr: NodeJS.ReadableStream | null;
  on(event: "message", listener: (message: unknown) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  on(event: "error", listener: (type: string, location: string, report: string) => void): this;
  once(event: "message", listener: (message: unknown) => void): this;
  once(event: "exit", listener: (code: number) => void): this;
  once(event: "error", listener: (type: string, location: string, report: string) => void): this;
  off?(event: string, listener: (...args: unknown[]) => void): this;
  kill(): boolean;
}

export type UtilityForkFn = (
  modulePath: string,
  args?: string[],
  options?: ForkOptions,
) => UtilityProcessLike;

export interface NextServerOptions {
  standaloneDir: string;
  db: DbTarget;
  authSecret: string;
  /**
   * Machine-wide attachments folder (machine.json uploadsDir, ADR-0026 §9);
   * missing on a PC provisioned before F1 until IT sets it up.
   */
  uploadsDir?: string;
  /** This PC's backup-status.json files, read by Settings > Backup status. */
  backupStatusFiles?: BackupStatusFiles;
  /** Licence checks for the server; absent means off. */
  licence?: {
    enforce: boolean;
    machineHash: string;
    publicKeys: string;
    markKey: string;
    userKey?: string;
    kept?: boolean;
  };
  /** Per-launch 256-bit shared token checked by the local bootstrap HTTP guard. */
  desktopToken?: string;
  /** Per-launch 256-bit secret enabling idle orphan-file sweeps via /api/internal/files/sweep. */
  sweepToken?: string;
  /** Calendar sync: the sealed token key, the loopback port and the release's sign-in clients. */
  calendar?: {
    tokenKey: string | null;
    loopbackPort: number;
    /** Where calendar apps on this PC read project links; absent when the port is taken. */
    feedPort?: number;
    googleClientId?: string;
    googleClientSecret?: string;
    microsoftClientId?: string;
  };
  /** Optional resource-integrity gate verified before every server start/restart. */
  verifyIntegrity?: () => void | Promise<void>;
  /** Override utilityProcess.fork for unit testing without spawning Electron. */
  fork?: UtilityForkFn;
  /** Override bundled bootstrap script path for unit testing. */
  bootstrapPath?: string;
  log: Logger;
  /** Called after an unexpected exit has been recovered (new URL). */
  onRestarted?: (url: string) => void;
  /** Called when the server keeps crashing and we gave up. */
  onFatal?: (message: string) => void;
  /** Called once when starting takes longer than usual (the splash says so). */
  onSlowStart?: () => void;
}

/**
 * A cold start right after Windows signs in is slow: on a client PC the server
 * took 54 s to boot and its first page another ~20 s, past the old 60 s limit
 * (main.log 2026-10-12). Each check may wait for that first page.
 */
export const START_TIMEOUT_MS = 180_000;
export const FIRST_PAGE_TIMEOUT_MS = 30_000;
export const SLOW_START_MS = 45_000;

const ALLOWED_OS_ENV_KEYS = new Set([
  "PATH",
  "PROGRAMFILES",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TZ",
]);

function pickAllowedOsEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === "string" && ALLOWED_OS_ENV_KEYS.has(key.toUpperCase())) {
      clean[key] = value;
    }
  }
  return clean;
}

/** The server's environment: minimal OS allowlist, loopback only, machine DB and folders. */
export function nextServerEnv(
  opts: Pick<
    NextServerOptions,
    "db" | "authSecret" | "uploadsDir" | "backupStatusFiles" | "licence" | "sweepToken" | "calendar"
  >,
  port = 0,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...pickAllowedOsEnv(base),
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    DB_SERVER: opts.db.host,
    DB_PORT: String(opts.db.port),
    DB_NAME: opts.db.database,
    DB_USER: opts.db.user,
    DB_PASSWORD: opts.db.password,
    TRUST_SERVER_CERT: "true",
    AUTH_SECRET: opts.authSecret,
    // Auth.js derives its URLs from this, never from a Host header (ADR-0032).
    AUTH_URL: port > 0 ? `http://127.0.0.1:${port}` : "",
    // Never the default (<cwd>/uploads): cwd is the install folder, which every update replaces.
    // Without the machine folder, uploads are off until IT sets it up (ADR-0026 §9).
    UPLOADS_ENABLED: opts.uploadsDir ? "true" : "false",
    UPLOADS_DIR: opts.uploadsDir ?? "",
    // Desktop on Windows scans uploads via Microsoft Defender; non-Windows dev shells have no MpCmdRun.
    AV_MODE: process.platform === "win32" ? "defender" : "disabled",
    // Defender cannot scan on a PC protected by another antivirus, which then checks files itself.
    AV_ALLOW_UNSCANNED: "true",
    // Empty in the web edition, where the backup status page is not offered.
    BACKUP_STATUS_FILE: opts.backupStatusFiles?.machine ?? opts.backupStatusFiles?.user ?? "",
    BACKUP_STATUS_USER_FILE: opts.backupStatusFiles?.user ?? "",
    FILES_SWEEP_TOKEN: opts.sweepToken ?? "",
    CALENDAR_TOKEN_KEY: opts.calendar?.tokenKey ?? "",
    CALENDAR_LOOPBACK_PORT: opts.calendar ? String(opts.calendar.loopbackPort) : "",
    CALENDAR_FEED_PORT: opts.calendar?.feedPort ? String(opts.calendar.feedPort) : "",
    CALENDAR_GOOGLE_CLIENT_ID: opts.calendar?.googleClientId ?? "",
    CALENDAR_GOOGLE_CLIENT_SECRET: opts.calendar?.googleClientSecret ?? "",
    CALENDAR_MICROSOFT_CLIENT_ID: opts.calendar?.microsoftClientId ?? "",
    TRUSTED_PROXY_COUNT: "0",
    NEXT_TELEMETRY_DISABLED: "1",
    PM_LICENCE_ENFORCE: opts.licence?.enforce ? "1" : "",
    PM_LICENCE_PUBLIC_KEYS: opts.licence?.publicKeys ?? "",
    PM_LICENCE_MARK_KEY: opts.licence?.markKey ?? "",
    PM_LICENCE_MACHINE: opts.licence?.machineHash ?? "",
    PM_LICENCE_USER_KEY: opts.licence?.userKey ?? "",
    PM_LICENCE_KEPT: opts.licence?.kept ? "1" : "",
  };
}

const defaultFork: UtilityForkFn = (modulePath, args, options): UtilityProcess => {
  // Lazy require lets unit tests import nextServerEnv without an Electron runtime.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { utilityProcess } = require("electron") as typeof import("electron");
  return utilityProcess.fork(modulePath, args, options);
};

/**
 * Runs the Next.js standalone server inside an Electron UtilityProcess bound to
 * 127.0.0.1:0 (keeping runAsNode disabled). Crashes are restarted with a limit;
 * quitting kills it synchronously.
 */
export class NextServer {
  private proc: UtilityProcessLike | null = null;
  private exited = true;
  private port = 0;
  private stopping = false;
  private crashes: number[] = [];
  readonly desktopToken: string;

  constructor(private readonly opts: NextServerOptions) {
    this.desktopToken = opts.desktopToken ?? crypto.randomBytes(32).toString("hex");
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** The address while the server runs; null while it starts, restarts or has stopped. */
  get runningUrl(): string | null {
    return this.proc && this.port > 0 ? this.url : null;
  }

  async start(): Promise<string> {
    this.stopping = false;
    await this.opts.verifyIntegrity?.();
    if (this.stopping) {
      throw new Error("The application server was stopped before startup completed.");
    }

    const { opts } = this;
    const bootNonce = crypto.randomBytes(16).toString("hex");
    const bootstrapPath = opts.bootstrapPath ?? path.join(__dirname, "next-bootstrap.js");
    const forkImpl = opts.fork ?? defaultFork;

    this.port = 0;
    this.exited = false;
    const proc = forkImpl(bootstrapPath, [], {
      cwd: opts.standaloneDir,
      env: {
        ...nextServerEnv(opts, 0),
        PM_STANDALONE_DIR: opts.standaloneDir,
        PM_DESKTOP_TOKEN: this.desktopToken,
        PM_BOOT_NONCE: bootNonce,
      },
      stdio: ["ignore", "pipe", "pipe"],
      serviceName: "modulus-next-server",
    });
    this.proc = proc;
    proc.stdout?.on("data", (d: Buffer) => opts.log.info(`[next] ${d.toString().trimEnd()}`));
    proc.stderr?.on("data", (d: Buffer) => opts.log.warn(`[next] ${d.toString().trimEnd()}`));

    const handleTermination = (detail: string) => {
      if (this.proc === proc) this.exited = true;
      if (this.proc !== proc) return;
      this.proc = null;
      if (this.stopping) return;
      opts.log.error(`[next] server ${detail}`);
      void this.recover();
    };

    proc.on("error", (type, location, report) => {
      handleTermination(`errored (${type} at ${location}): ${report}`);
    });
    proc.on("exit", (code) => {
      handleTermination(`exited unexpectedly (code ${code})`);
    });

    const slow = setTimeout(() => opts.onSlowStart?.(), SLOW_START_MS);
    try {
      this.port = await waitForPortMessage(
        proc,
        START_TIMEOUT_MS,
        () => this.proc === proc && !this.exited && !this.stopping,
      );
      await waitForHttp(
        `${this.url}/login`,
        START_TIMEOUT_MS,
        () => this.proc === proc && !this.exited && !this.stopping,
        {
          desktopToken: this.desktopToken,
          bootNonce,
        },
      );
    } catch (err) {
      if (this.proc === proc) {
        this.proc = null;
        this.exited = true;
      }
      if (proc.pid !== undefined) {
        try {
          proc.kill();
        } catch {
          /* already exited */
        }
      }
      throw err;
    } finally {
      clearTimeout(slow);
    }
    opts.log.info(`[next] ready at ${this.url}`);
    return this.url;
  }

  private async recover(): Promise<void> {
    const now = Date.now();
    this.crashes = this.crashes.filter((t) => now - t < 5 * 60_000);
    this.crashes.push(now);
    if (this.crashes.length > 3) {
      this.opts.onFatal?.("The application server keeps stopping unexpectedly.");
      return;
    }
    try {
      const url = await this.start();
      this.opts.onRestarted?.(url);
    } catch (err) {
      this.opts.log.error("[next] restart failed", err);
      this.opts.onFatal?.("The application server could not be restarted.");
    }
  }

  /** Synchronous: safe to call from `will-quit`, where async work is not awaited. */
  stop(): void {
    this.stopping = true;
    const proc = this.proc;
    const alreadyExited = this.exited;
    this.proc = null;
    this.exited = true;
    if (proc && !alreadyExited && proc.pid !== undefined) proc.kill();
  }

  /** Stop and wait until the process is gone (used before a restore). */
  async stopAndWait(timeoutMs = 10_000): Promise<void> {
    const proc = this.proc;
    const alreadyExited = this.exited;
    this.stop();
    if (!proc || alreadyExited) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      const done = () => {
        clearTimeout(t);
        resolve();
      };
      proc.once("exit", done);
      proc.once("error", done);
    });
  }
}

function waitForPortMessage(
  proc: UtilityProcessLike,
  timeoutMs: number,
  alive: () => boolean,
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (!alive()) {
      reject(new Error("The application server stopped while starting (see log)."));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `The application server did not report a listening port within ${timeoutMs / 1000}s.`,
        ),
      );
    }, timeoutMs);

    const onMessage = (message: unknown) => {
      if (
        message &&
        typeof message === "object" &&
        "port" in message &&
        typeof (message as { port?: unknown }).port === "number"
      ) {
        const port = (message as { port: number }).port;
        if (Number.isInteger(port) && port > 0 && port <= 65535) {
          cleanup();
          resolve(port);
        }
      }
    };
    const onStop = () => {
      cleanup();
      reject(new Error("The application server stopped while starting (see log)."));
    };
    const cleanup = () => {
      clearTimeout(timer);
      proc.off?.("message", onMessage);
      proc.off?.("exit", onStop);
      proc.off?.("error", onStop);
    };

    proc.on("message", onMessage);
    proc.once("exit", onStop);
    proc.once("error", onStop);
  });
}

export async function waitForHttp(
  url: string,
  timeoutMs: number,
  alive: () => boolean,
  auth: { desktopToken: string; bootNonce: string },
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive()) throw new Error("The application server stopped while starting (see log).");
    try {
      const res = await fetch(url, {
        redirect: "manual",
        headers: {
          [DESKTOP_TOKEN_HEADER]: auth.desktopToken,
          [BOOT_PROBE_HEADER]: "1",
        },
        signal: AbortSignal.timeout(FIRST_PAGE_TIMEOUT_MS),
      });
      if (res.status < 500 && res.headers.get(BOOT_NONCE_HEADER) === auth.bootNonce) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The application server did not start within ${timeoutMs / 1000}s.`);
}
