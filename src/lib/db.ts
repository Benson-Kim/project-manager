import sql from "mssql";
import { isUnreachable as isSilence, PROBE_TIMEOUT_MS, servedOneRequest } from "./db-probe";
import { recoverDatabase } from "./db-recovery";
import { getEnv } from "./env";
import {
  AppError,
  appErrorFromProc,
  DatabaseTimeoutError,
  DatabaseUnavailableError,
} from "./errors";
import { createThrottledLogger, safeErrorMeta, singleLine } from "./log";
import { getRequestContext, resolveRequestId } from "./request-context";
import { logTelemetry, SLOW_QUERY_THRESHOLD_MS } from "./telemetry";

/**
 * Shared connection pool. ALL data access goes through stored procedures —
 * repositories call `execProc` / `execProcTx`; inline SQL is forbidden
 * (enforced by ESLint `no-restricted-syntax` and src/tests/no-inline-sql.test.ts;
 * see AGENTS.md).
 */
let pool: Promise<sql.ConnectionPool> | undefined;
let resolvedPool: sql.ConnectionPool | undefined;
let activeQueries = 0;
const dbLogThrottle = createThrottledLogger({ intervalMs: 15_000 });

export interface DbPoolMetrics {
  configuredMax: number;
  connected: boolean;
  connecting: boolean;
  activeQueries: number;
  size?: number;
  available?: number;
  borrowed?: number;
  pending?: number;
}

/** Snapshot of SQL connection pool utilization and active proc count. */
export function getDbPoolMetrics(): DbPoolMetrics {
  const connected = Boolean(resolvedPool?.connected);
  let counts: Partial<Pick<DbPoolMetrics, "size" | "available" | "borrowed" | "pending">> = {};
  if (resolvedPool) {
    try {
      // mssql v12 exposes size/available/borrowed/pending getters directly on ConnectionPool.
      if (typeof resolvedPool.size === "number") {
        counts = {
          size: resolvedPool.size,
          available: resolvedPool.available,
          borrowed: resolvedPool.borrowed,
          pending: resolvedPool.pending,
        };
      }
    } catch {
      // Pool was closed concurrently between check and getter read.
    }
  }
  return {
    configuredMax: POOL_MAX,
    connected,
    connecting: Boolean(pool && !resolvedPool),
    activeQueries,
    ...counts,
  };
}

/**
 * How long one statement may run before the app stops waiting for it. The driver's own
 * default is 15s, which a long report crosses; set here so the ceiling is one named
 * number rather than a library default nobody chose.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/** Connecting is cheap when the server is there, so waiting longer only delays the outage notice. */
const CONNECT_TIMEOUT_MS = 15_000;

/** Connections the app may hold at once. Named so the queue wait below can refer to it. */
const POOL_MAX = 10;

/**
 * How long a request may queue for a free connection. Left unset the pool library picks
 * 30s of its own, which stacks on top of the 30s a statement is then allowed to run and
 * the probe after that: a bounded wait made out of three separate ceilings nobody chose
 * together. Short on purpose — with {@link POOL_MAX} connections and procs that answer in
 * milliseconds, a queue this long means the engine has already stopped keeping up, and
 * waiting out a second statement's worth of time tells the user nothing new.
 */
const ACQUIRE_TIMEOUT_MS = 15_000;

function config(): sql.config {
  const env = getEnv();
  return {
    server: env.DB_SERVER,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    requestTimeout: REQUEST_TIMEOUT_MS,
    options: {
      encrypt: true,
      // Trust the server certificate when explicitly requested (e.g. bundled
      // Docker compose with the stock SQL Server image) or in non-production
      // environments. In production, mount a trusted CA cert instead.
      trustServerCertificate: env.TRUST_SERVER_CERT || process.env.NODE_ENV !== "production",
    },
    pool: {
      max: POOL_MAX,
      min: 0,
      idleTimeoutMillis: 30_000,
      acquireTimeoutMillis: ACQUIRE_TIMEOUT_MS,
    },
  };
}

export function getPool(): Promise<sql.ConnectionPool> {
  if (!pool) {
    const creating = new sql.ConnectionPool(config())
      .connect()
      .then(async (p) => {
        if (pool !== creating) {
          // closePool() or error eviction superseded this connection while it was connecting.
          await Promise.resolve(p.close?.()).catch(() => undefined);
          return p;
        }
        resolvedPool = p;
        // Idle/broken connection errors must not crash the process, and a poisoned
        // pool must be evicted so the next caller opens a fresh one.
        if (typeof p.on === "function") {
          p.on("error", (err) => {
            if (dbLogThrottle.shouldLog("pool")) {
              console.error("[db] pool error:", safeErrorMeta(err));
            }
            if (pool === creating) {
              pool = undefined;
              resolvedPool = undefined;
              void Promise.resolve(p.close?.()).catch(() => undefined);
            }
          });
        }
        return p;
      })
      .catch((err) => {
        // Do NOT cache a rejected promise — allow the next call to retry.
        if (pool === creating) {
          pool = undefined;
          resolvedPool = undefined;
        }
        throw err;
      });
    pool = creating;
  }
  return pool;
}

/** For tests / graceful shutdown. */
export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = undefined;
    resolvedPool = undefined;
    try {
      await (await p).close();
    } catch {
      // already closed or failed to connect
    }
  }
}

/**
 * SQL Server refused the app's credentials. The driver reports it as a connection error,
 * but the engine is there and answering — it said no. Only the readiness probe treats a
 * refused login as silence, because a server that will not let the app in is not ready
 * for it; on the request path it must not be, or every call waits out a recovery that
 * retries the same rejected login until its deadline and then calls the database down.
 */
function isLoginRejected(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "ELOGIN";
}

/** The server is down or not answering: no connection, or a request that never came back. */
export function isUnreachable(err: unknown): boolean {
  if (isLoginRejected(err)) return false;
  return err instanceof sql.ConnectionError || isSilence(err);
}

/**
 * No connection came free within {@link ACQUIRE_TIMEOUT_MS}. The pool library raises an
 * error of its own for this — `class TimeoutError extends Error {}` with no code, `name`
 * left as "Error", and the only message it carries is "operation timed out for an unknown
 * reason" — so there is nothing to match on but the class, and nothing in the log a reader
 * could act on until this arm says what the wait was for. The statement never reached the
 * engine.
 */
function isPoolExhausted(err: unknown): boolean {
  return err instanceof Error && err.constructor.name === "TimeoutError";
}

/**
 * The engine took this request and ran out of time on it. The driver says which:
 * a request that outlived its timeout is a RequestError, while a connection that
 * failed or a socket that died is a ConnectionError. On its own this says nothing
 * about the server — a slow statement and an engine that has stopped serving raise
 * the same error — so the caller still has to ask whether it can serve.
 */
export function isRequestTimeout(err: unknown): boolean {
  return err instanceof sql.RequestError && err.code === "ETIMEOUT";
}

/** A fresh login with the app's credentials, so a dead pooled connection can't pass for ready. */
async function probeLogin(): Promise<void> {
  const raw = new sql.ConnectionPool(config());
  if (typeof raw.on === "function") raw.on("error", () => undefined);
  const probe = await raw.connect();
  try {
    // Login succeeded.
  } finally {
    await Promise.resolve(probe.close?.()).catch(() => undefined);
  }
}

/**
 * Readiness the engine has to earn: one small request, not just a port and a login.
 * Judged by the probe's own silence test, not the request path's: here a refused login
 * is still "not ready", which is the distinction {@link isLoginRejected} draws.
 */
function probeRequest(): Promise<boolean> {
  return servedOneRequest(() => {
    const raw = new sql.ConnectionPool({
      ...config(),
      connectionTimeout: PROBE_TIMEOUT_MS,
      requestTimeout: PROBE_TIMEOUT_MS,
    });
    if (typeof raw.on === "function") raw.on("error", () => undefined);
    return raw.connect();
  }, isSilence);
}

let probing: Promise<boolean> | undefined;

/**
 * One probe for the episode, however many requests time out in it. A brownout times out
 * every query at once, and each probe opens a fresh connection pool: probing per query
 * would answer a server that is already failing to serve with one new login per query,
 * which is what made the original brownout unrecoverable and what the recovery path's own
 * single-flight guard exists to prevent. Only a probe still in flight is shared — the
 * answer is dropped as soon as it settles, so a later episode is never told about this one.
 */
function probeRequestOnce(): Promise<boolean> {
  probing ??= probeRequest().finally(() => {
    probing = undefined;
  });
  return probing;
}

const probes = { probe: probeLogin, serves: probeRequest };

/**
 * The pool, or DatabaseUnavailableError when the server can't be reached. Nothing was
 * sent yet, so connecting again once a stopped service is running repeats no work.
 */
async function connectedPool(): Promise<sql.ConnectionPool> {
  try {
    return await getPool();
  } catch (err) {
    if (dbLogThrottle.shouldLog("connect")) {
      console.error("[db] connect failed:", safeErrorMeta(err));
    }
    if (!isUnreachable(err)) throw new AppError("INTERNAL", "Database operation failed");
  }
  if (await recoverDatabase(probes)) {
    await closePool();
    try {
      return await getPool();
    } catch (err) {
      if (dbLogThrottle.shouldLog("connect")) {
        console.error("[db] reconnect failed:", safeErrorMeta(err));
      }
      if (!isUnreachable(err)) throw new AppError("INTERNAL", "Database operation failed");
    }
  }
  throw new DatabaseUnavailableError();
}

/** A Buffer binds as VARBINARY: a BINARY(n) parameter such as a hash. */
export type ProcParams = Record<string, string | number | boolean | Date | Buffer | null>;

export interface ProcResult<T> {
  rows: T[];
  /** RETURN value of the procedure (0 = success by convention). */
  returnValue: number;
  rowsAffected: number[];
}

/** SQL Server lock-contention / deadlock numbers that should log and map to retryable busy. */
const BUSY_SQL_NUMBERS = new Set([1205, 1222, 50999]);

async function classifyDbFailure(err: unknown, operation: string): Promise<never> {
  if (err instanceof AppError) throw err;
  // ADR-0012: THROW 50001–50007 from procs → typed AppError; anything else
  // is logged server-side and surfaced as a classified failure.
  if (err instanceof sql.RequestError && typeof err.number === "number") {
    if (err.number >= 50001 && err.number <= 50007) {
      throw appErrorFromProc(err.number, err.message);
    }
    if (BUSY_SQL_NUMBERS.has(err.number)) {
      console.error(`[db] ${singleLine(operation)} busy (SQL ${err.number}):`, safeErrorMeta(err));
      throw new DatabaseTimeoutError();
    }
  }
  if (isPoolExhausted(err)) {
    console.error(
      `[db] ${singleLine(operation)} gave up after ${ACQUIRE_TIMEOUT_MS}ms waiting for a free connection: ` +
        `all ${POOL_MAX} are in use. It never reached the server.`,
    );
    throw new DatabaseTimeoutError();
  }
  console.error(`[db] ${singleLine(operation)} failed:`, safeErrorMeta(err));
  if (isRequestTimeout(err)) {
    // A statement that outlived its timeout is not evidence that the server is gone:
    // ask the engine for one small request. Serving it means this statement was slow,
    // and restarting a working service would only take the app away from its user.
    if (await probeRequestOnce()) throw new DatabaseTimeoutError();
    void closePool();
    void recoverDatabase(probes);
    throw new DatabaseUnavailableError();
  }
  if (isUnreachable(err)) {
    // The request may have run, so it is never repeated; evict the dead pool so the next one
    // connects cleanly once SQL Server is up.
    void closePool();
    void recoverDatabase(probes);
    throw new DatabaseUnavailableError();
  }
  throw new AppError("INTERNAL", "Database operation failed");
}

async function bindAndExecute<T>(
  request: sql.Request,
  procName: string,
  params: ProcParams,
  inTx = false,
): Promise<sql.IProcedureResult<T>> {
  for (const [key, value] of Object.entries(params)) {
    request.input(key, value);
  }
  const startedAt = performance.now();
  activeQueries += 1;
  try {
    const result = await request.execute<T>(procName);
    const durationMs = performance.now() - startedAt;
    if (durationMs >= SLOW_QUERY_THRESHOLD_MS && dbLogThrottle.shouldLog(`slow:${procName}`)) {
      const fallbackRequestId = getRequestContext()?.requestId
        ? undefined
        : await resolveRequestId();
      logTelemetry("warn", "db.slow_query", {
        ...(fallbackRequestId ? { requestId: fallbackRequestId } : {}),
        proc: singleLine(procName),
        durationMs: Math.round(durationMs),
        inTx,
        pool: getDbPoolMetrics(),
      });
    }
    return result;
  } catch (err) {
    return await classifyDbFailure(err, procName);
  } finally {
    activeQueries = Math.max(0, activeQueries - 1);
  }
}

/** Execute a stored procedure with named, parameterised inputs. */
export async function execProc<T = unknown>(
  procName: string,
  params: ProcParams = {},
): Promise<T[]> {
  const result = await execProcFull<T>(procName, params);
  return result.rows;
}

/** Execute a stored procedure and return rows + return value + rowsAffected. */
export async function execProcFull<T = unknown>(
  procName: string,
  params: ProcParams = {},
): Promise<ProcResult<T>> {
  const p = await connectedPool();
  const result = await bindAndExecute<T>(p.request(), procName, params);
  return {
    rows: (result.recordset ?? []) as T[],
    returnValue: result.returnValue,
    rowsAffected: result.rowsAffected,
  };
}

/** Execute a stored procedure that returns several result sets, in order. */
export async function execProcSets(
  procName: string,
  params: ProcParams = {},
): Promise<unknown[][]> {
  const p = await connectedPool();
  const result = await bindAndExecute<unknown>(p.request(), procName, params);
  return (result.recordsets ?? []) as unknown[][];
}

/** The transaction handle `withTransaction` passes to its callback. */
export type DbTransaction = sql.Transaction;

/** Execute a stored procedure inside an existing transaction. */
export async function execProcTx<T = unknown>(
  tx: DbTransaction,
  procName: string,
  params: ProcParams = {},
): Promise<T[]> {
  const result = await bindAndExecute<T>(new sql.Request(tx), procName, params, true);
  return (result.recordset ?? []) as T[];
}

/**
 * Run several proc calls atomically. Rolls back on any thrown error.
 *
 *   await withTransaction(async (tx) => {
 *     await execProcTx(tx, "usp_A", {...});
 *     await execProcTx(tx, "usp_B", {...});
 *   });
 */
export async function withTransaction<T>(fn: (tx: sql.Transaction) => Promise<T>): Promise<T> {
  const p = await connectedPool();
  const tx = new sql.Transaction(p);
  try {
    await tx.begin();
  } catch (err) {
    return await classifyDbFailure(err, "tx.begin");
  }
  let out: T;
  try {
    out = await fn(tx);
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // connection already dead — nothing to roll back
    }
    throw err;
  }
  try {
    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // connection already dead or transaction already rolled back
    }
    return await classifyDbFailure(err, "tx.commit");
  }
  return out;
}

export { sql };
