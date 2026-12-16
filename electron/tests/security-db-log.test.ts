import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const driver = vi.hoisted(() => ({
  configs: [] as Record<string, unknown>[],
  connect: undefined as unknown as () => Promise<unknown>,
}));

vi.mock("mssql", () => {
  class ConnectionPool {
    constructor(config: Record<string, unknown>) {
      driver.configs.push(config);
    }
    connect() {
      return driver.connect();
    }
  }
  const sql = { ConnectionPool };
  return { default: sql, ...sql };
});

import { servesRequests, waitForSql } from "../db";
import { PROBE_TIMEOUT_MS, servedOneRequest, type ProbeConnection } from "../db-probe";
import { createDatabaseRecovery } from "../db-recovery";
import { createDbWatchdog } from "../db-watchdog";
import { createLogger } from "../log";

const TIMESTAMPED = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z (?:INFO|WARN|ERROR)\b/;

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-security-log-"));
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  driver.configs.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const lines = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);

describe("main.log", () => {
  it("keeps one timestamp prefix per call, so a message cannot forge a log line", () => {
    const log = createLogger(dir);
    log.info("first\n2026-12-01T00:00:00.000Z INFO [db-watchdog] the database engine is back");
    log.error("second", new Error("boom\r\n2026-12-01T00:00:00.000Z WARN [licence] ok"));
    const stamped = lines(log.file).filter((l) => TIMESTAMPED.test(l));
    expect(stamped).toHaveLength(2);
  });

  it("stays inside its size cap while a failure repeats", () => {
    const max = 2_000;
    const log = createLogger(dir, "main.log", max);
    for (let i = 0; i < 2_000; i++)
      log.warn(`[database] connection unavailable (service stopped) ${i}`);
    const files = fs.readdirSync(dir).filter((f) => f.startsWith("main.log"));
    expect(files.length).toBeLessThanOrEqual(4);
    const total = files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
    expect(total).toBeLessThanOrEqual(4 * (max + 200));
  });

  it("never writes the database password when the engine refuses the connection", async () => {
    const password = crypto.randomBytes(12).toString("hex");
    driver.connect = () =>
      Promise.reject(
        Object.assign(new Error("Login failed for user 'pm_app'."), { code: "ELOGIN" }),
      );
    vi.useFakeTimers();
    const target = { host: "127.0.0.1", port: 14330, user: "pm_app", password, database: "d" };
    const failure = waitForSql(target, 1).then(
      () => "resolved",
      (err: Error) => `${err.message}\n${err.stack ?? ""}`,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const text = await failure;
    expect(text).toContain("did not accept connections");
    expect(text.includes(password)).toBe(false);

    const log = createLogger(dir);
    log.error("[database] automatic recovery failed", new Error(text));
    expect(fs.readFileSync(log.file, "utf8").includes(password)).toBe(false);
  });
});

describe("the probe's own connection", () => {
  it("is one pooled connection with short timeouts, encrypted, to the configured target only", async () => {
    driver.connect = async () => ({
      request: () => ({ execute: async () => ({ recordset: [{ Name: "Admin" }] }) }),
      close: async () => undefined,
    });
    const password = crypto.randomBytes(12).toString("hex");
    const target = {
      host: "127.0.0.1",
      port: 14330,
      user: "pm_app",
      password,
      database: "ProjectManager",
    };

    await expect(servesRequests(target)).resolves.toBe(true);

    const config = driver.configs[0]!;
    expect(config.server).toBe("127.0.0.1");
    expect(config.port).toBe(14330);
    expect(config.database).toBe("ProjectManager");
    expect(config.connectionTimeout).toBe(PROBE_TIMEOUT_MS);
    expect(config.requestTimeout).toBe(PROBE_TIMEOUT_MS);
    expect((config.pool as { max: number }).max).toBe(1);
    expect((config.options as { encrypt: boolean }).encrypt).toBe(true);
  });

  it("returns only a boolean, never what the procedure returned", async () => {
    const rows = [{ Name: crypto.randomBytes(6).toString("hex") }];
    const open = async (): Promise<ProbeConnection> => ({
      request: () => ({ execute: async () => ({ recordset: rows }) }),
      close: async () => undefined,
    });
    expect(await servedOneRequest(open, () => false)).toBe(true);
  });

  it("closes what it opened after success, an engine error and a timeout, exactly once", async () => {
    for (const outcome of [
      () => Promise.resolve({}),
      () => Promise.reject(Object.assign(new Error("denied"), { code: "EREQUEST" })),
      () => Promise.reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })),
    ]) {
      const close = vi.fn(async () => undefined);
      const open = async (): Promise<ProbeConnection> => ({
        request: () => ({ execute: outcome }),
        close,
      });
      await servedOneRequest(open, (e) => (e as { code?: string }).code === "ETIMEOUT");
      expect(close).toHaveBeenCalledTimes(1);
    }
  });

  it("gives up on an open that never settles", async () => {
    vi.useFakeTimers();
    let answer: boolean | undefined;
    void servedOneRequest(
      () => new Promise<ProbeConnection>(() => undefined),
      () => true,
    ).then((v) => (answer = v));
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS * 4);
    expect(answer).toBe(false);
  });

  it("gives up on a close that never settles", async () => {
    vi.useFakeTimers();
    let answer: boolean | undefined;
    const open = async (): Promise<ProbeConnection> => ({
      request: () => ({ execute: async () => ({}) }),
      close: () => new Promise(() => undefined),
    });
    void servedOneRequest(open, () => false).then((v) => (answer = v));
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS * 4);
    expect(answer).toBe(true);
  });

  it("never rejects when the classifier itself throws", async () => {
    const open = async (): Promise<ProbeConnection> => ({
      request: () => ({ execute: () => Promise.reject(new Error("x")) }),
      close: async () => undefined,
    });
    await expect(
      servedOneRequest(open, () => {
        throw new Error("classifier bug");
      }),
    ).resolves.toBe(false);
  });

  it("a probe that never answers must not wedge the watchdog for the rest of the session", async () => {
    vi.useFakeTimers();
    const onDown = vi.fn(async () => true);
    const watchdog = createDbWatchdog({
      reachable: () => new Promise<boolean>(() => undefined),
      ensureReady: async () => false,
      attended: () => true,
      onRecovered: () => undefined,
      onDown,
      log: { file: "", info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    void watchdog.check();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const second = watchdog.check();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await second).not.toBe("busy");
  });
});

describe("what the recovery writes to main.log", () => {
  function recovery(overrides: Partial<Parameters<typeof createDatabaseRecovery>[0]> = {}) {
    const written: string[] = [];
    const log = {
      file: "",
      info: (m: string) => written.push(m),
      warn: (m: string) => written.push(m),
      error: (m: string) => written.push(m),
    };
    const r = createDatabaseRecovery({
      reachable: async () => true,
      serviceState: async () => "running",
      startService: async () => true,
      waitForSql: async () => undefined,
      serves: async () => false,
      repairService: async () => false,
      log,
      ...overrides,
    });
    return { r, written };
  }

  it("writes one line for a whole episode of an engine that answers but does not serve", async () => {
    const { r, written } = recovery();
    for (let i = 0; i < 100; i++) await r.ensureReady();
    expect(written).toHaveLength(1);
  });

  it("writes one line per episode, not per check, while flapping", async () => {
    let healthy = false;
    const { r, written } = recovery({ serves: async () => healthy });
    for (let i = 0; i < 40; i++) {
      healthy = i % 4 === 3;
      await r.ensureReady();
    }
    expect(written.length).toBeLessThanOrEqual(10);
  });

  it("writes few lines for a service that is stopped and cannot be started, however often it is checked", async () => {
    const { r, written } = recovery({
      reachable: async () => false,
      serviceState: async () => "stopped",
      startService: async () => false,
    });
    for (let i = 0; i < 100; i++) await r.ensureReady();
    expect(written.length).toBeLessThanOrEqual(3);
  });
});
