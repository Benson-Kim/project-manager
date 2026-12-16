import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  isListening: vi.fn<(host: string, port: number) => Promise<boolean>>(),
  getServiceState: vi.fn<(instance: string) => Promise<string>>(),
  startService: vi.fn<(instance: string) => Promise<boolean>>(),
}));
vi.mock("../windows-sql-service", () => ({
  ...service,
  defaultWindowsSqlServiceAdapter: service,
}));

/**
 * Enough of the driver to run `bindAndExecute` for real. The arms under test decide what
 * to do with a failure *and* how many connections that costs, and only a fake that counts
 * pools can see the second half: the recovery module never runs on these paths.
 */
const driver = vi.hoisted(() => {
  /** The short timeouts `probeRequest` builds its pool with; checked against the real one below. */
  const PROBE_MS = 5_000;

  class MssqlError extends Error {
    code?: string;
    number?: number;
    constructor(message: string, code?: string) {
      super(message);
      this.code = code;
    }
  }
  class RequestError extends MssqlError {
    constructor(message: string, code?: string) {
      super(message, code);
      this.name = "RequestError";
    }
  }
  class ConnectionError extends MssqlError {
    constructor(message: string, code?: string) {
      super(message, code);
      this.name = "ConnectionError";
    }
  }

  interface PoolConfig {
    connectionTimeout?: number;
    pool?: { max?: number; acquireTimeoutMillis?: number };
  }

  const opened: { probe: boolean; config: PoolConfig }[] = [];
  const answer = {
    /** What the app's own request does. */
    statement: (): Promise<unknown> => Promise.reject(new RequestError("not set", "ETIMEOUT")),
    /** What the probe's one small request does. */
    probe: (): Promise<unknown> => Promise.reject(new RequestError("not set", "ETIMEOUT")),
    /** Whether the probe can connect at all — a refused login never reaches a request. */
    probeConnect: (): Promise<void> => Promise.resolve(),
  };

  class ConnectionPool {
    private readonly isProbe: boolean;
    constructor(config: PoolConfig) {
      this.isProbe = config.connectionTimeout === PROBE_MS;
      opened.push({ probe: this.isProbe, config });
    }
    async connect(): Promise<this> {
      if (this.isProbe) await answer.probeConnect();
      return this;
    }
    on(): this {
      return this;
    }
    request() {
      const run = this.isProbe ? answer.probe : answer.statement;
      return { input: () => undefined, execute: () => run() };
    }
    close(): Promise<void> {
      return Promise.resolve();
    }
  }

  return { PROBE_MS, opened, answer, RequestError, ConnectionError, ConnectionPool };
});

vi.mock("mssql", () => {
  const sql = {
    ConnectionPool: driver.ConnectionPool,
    Request: class {},
    Transaction: class {},
    RequestError: driver.RequestError,
    ConnectionError: driver.ConnectionError,
  };
  return { default: sql, ...sql };
});

import { PROBE_TIMEOUT_MS } from "../db-probe";
import { closePool, execProc } from "../db";
import { DatabaseTimeoutError, DatabaseUnavailableError } from "../errors";

/** A statement that outlived its timeout, as the driver raises it. */
const timedOut = (ms: number) =>
  new driver.RequestError(`Timeout: Request failed to complete in ${ms}ms`, "ETIMEOUT");

/** What the pool library raises when no connection came free: no code, name left as "Error". */
class TimeoutError extends Error {}

function deferred<T = void>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** Let every pending microtask and timer-zero callback run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const probesOpened = () => driver.opened.filter((p) => p.probe);

const reasons = async (calls: Promise<unknown>[]) =>
  (await Promise.allSettled(calls)).map((r) => (r.status === "rejected" ? r.reason : r.value));

describe("a request the database did not complete", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    process.env.DB_PASSWORD = "x".repeat(16);
    delete process.env.DB_SERVICE_INSTANCE;
    driver.opened.length = 0;
    driver.answer.statement = () => Promise.reject(timedOut(30_000));
    driver.answer.probe = () => Promise.reject(timedOut(driver.PROBE_MS));
    driver.answer.probeConnect = () => Promise.resolve();
  });

  afterEach(async () => {
    await closePool();
    vi.restoreAllMocks();
  });

  it("builds its probe pool with the probe's own timeouts", () => {
    // The fake tells a probe pool from the app's by this number; keep them one number.
    expect(driver.PROBE_MS).toBe(PROBE_TIMEOUT_MS);
  });

  it("bounds the wait for a free connection instead of leaving it to the library", async () => {
    await expect(execProc("dbo.usp_Anything")).rejects.toBeInstanceOf(DatabaseUnavailableError);

    // Left unset the library picks 30s of its own, which lands on top of the 30s the
    // statement then gets and the probe after it: a bounded wait nobody chose together.
    const main = driver.opened.find((p) => !p.probe);
    expect(main?.config.pool?.acquireTimeoutMillis).toBe(15_000);
    expect(main?.config.pool?.max).toBe(10);
  });

  /**
   * The brownout: SQL Express paged out, answering its port while every request times out.
   * Each probe opens a fresh connection pool, so probing per request would answer an engine
   * that is already failing to serve with one new login per request — the thing that made
   * the 2026-10-12 brownout unrecoverable. `db-brownout.test.ts` cannot see this: it
   * exercises the recovery module, and this path never reaches it.
   */
  it("opens one probe for the episode, not one for every request that timed out", async () => {
    const gate = deferred();
    driver.answer.probe = () => gate.promise.then(() => Promise.reject(timedOut(driver.PROBE_MS)));

    const calls = Array.from({ length: 5 }, () => execProc("dbo.usp_Anything"));
    const quiet = calls.map((c) => c.catch(() => undefined));
    await settle();

    // Every one of them is in the timeout arm now, with the probe still unanswered.
    expect(probesOpened()).toHaveLength(1);

    gate.release();
    await Promise.all(quiet);
    for (const reason of await reasons(calls)) {
      expect(reason).toBeInstanceOf(DatabaseUnavailableError);
    }
    expect(probesOpened()).toHaveLength(1);
  });

  it("gives all of them the same answer when the engine is only slow", async () => {
    const gate = deferred();
    driver.answer.probe = () => gate.promise.then(() => ({ recordset: [] }));

    const calls = Array.from({ length: 5 }, () => execProc("dbo.usp_SlowReport"));
    const quiet = calls.map((c) => c.catch(() => undefined));
    await settle();
    gate.release();
    await Promise.all(quiet);

    for (const reason of await reasons(calls)) {
      expect(reason).toBeInstanceOf(DatabaseTimeoutError);
      expect(reason).not.toBeInstanceOf(DatabaseUnavailableError);
    }
    expect(probesOpened()).toHaveLength(1);
  });

  it("asks again in a later episode rather than reusing the answer from this one", async () => {
    await expect(execProc("dbo.usp_Anything")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(probesOpened()).toHaveLength(1);

    await expect(execProc("dbo.usp_Anything")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(probesOpened()).toHaveLength(2);
  });

  it("counts a probe whose login is refused as an engine that is not serving", async () => {
    driver.answer.probeConnect = () =>
      Promise.reject(new driver.ConnectionError("Login failed.", "ELOGIN"));

    await expect(execProc("dbo.usp_Anything")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(probesOpened()).toHaveLength(1);
  });

  /**
   * A refused login on the request path is the engine saying no, not an engine that is gone:
   * it must not start a recovery that retries the same rejected login until its deadline and
   * then reports the database down. The readiness probe above still counts it as not serving.
   */
  it("does not treat a refused login as an outage", async () => {
    driver.answer.statement = () =>
      Promise.reject(new driver.ConnectionError("Login failed.", "ELOGIN"));

    const err = await execProc("dbo.usp_Anything").catch((e: unknown) => e);

    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).not.toBeInstanceOf(DatabaseTimeoutError);
    expect(probesOpened()).toHaveLength(0);
  });

  it("says what a request that never got a connection was waiting for", async () => {
    driver.answer.statement = () => Promise.reject(new TimeoutError());

    await expect(execProc("dbo.usp_Anything")).rejects.toBeInstanceOf(DatabaseTimeoutError);

    const logged = vi.mocked(console.error).mock.calls.map((args) => args.join(" "));
    expect(logged.some((line) => line.includes("waiting for a free connection"))).toBe(true);
    // Nothing is probed or restarted: the statement never reached the server.
    expect(probesOpened()).toHaveLength(0);
  });
});
