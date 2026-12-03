import sql from "mssql";
import {
  isUnreachable as isSilence,
  PROBE_TIMEOUT_MS,
  servedOneRequest,
} from "../../electron/db-probe";
import { recoverDatabase } from "./db-recovery";
import { getEnv } from "./env";
import { AppError, appErrorFromProc, DatabaseUnavailableError } from "./errors";

/**
 * Shared connection pool. ALL data access goes through stored procedures —
 * repositories call `execProc` / `execProcTx`; inline SQL is forbidden
 * (enforced by ESLint `no-restricted-syntax` and src/tests/no-inline-sql.test.ts;
 * see AGENTS.md).
 */
let pool: Promise<sql.ConnectionPool> | undefined;

function config(): sql.config {
  const env = getEnv();
  return {
    server: env.DB_SERVER,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    options: {
      encrypt: true,
      // Trust the server certificate when explicitly requested (e.g. bundled
      // Docker compose with the stock SQL Server image) or in non-production
      // environments. In production, mount a trusted CA cert instead.
      trustServerCertificate: env.TRUST_SERVER_CERT || process.env.NODE_ENV !== "production",
    },
    pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  };
}

export function getPool(): Promise<sql.ConnectionPool> {
  if (!pool) {
    pool = new sql.ConnectionPool(config())
      .connect()
      .then((p) => {
        // Idle/broken connection errors must not crash the process.
        p.on("error", (err) => {
          console.error("[db] pool error:", err);
        });
        return p;
      })
      .catch((err) => {
        // Do NOT cache a rejected promise — allow the next call to retry.
        pool = undefined;
        throw err;
      });
  }
  return pool;
}

/** For tests / graceful shutdown. */
export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = undefined;
    await (await p).close();
  }
}

/** The server is down or not answering: no connection, or a request that never came back. */
export function isUnreachable(err: unknown): boolean {
  return err instanceof sql.ConnectionError || isSilence(err);
}

/** A fresh login with the app's credentials, so a dead pooled connection can't pass for ready. */
async function probeLogin(): Promise<void> {
  const probe = await new sql.ConnectionPool(config()).connect();
  await probe.close();
}

/** Readiness the engine has to earn: one small request, not just a port and a login. */
function probeRequest(): Promise<boolean> {
  return servedOneRequest(
    () =>
      new sql.ConnectionPool({
        ...config(),
        connectionTimeout: PROBE_TIMEOUT_MS,
        requestTimeout: PROBE_TIMEOUT_MS,
      }).connect(),
    isUnreachable,
  );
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
    console.error("[db] connect failed:", err);
    if (!isUnreachable(err)) throw err;
  }
  if (await recoverDatabase(probes)) {
    try {
      return await getPool();
    } catch (err) {
      if (!isUnreachable(err)) throw err;
    }
  }
  throw new DatabaseUnavailableError();
}

export type ProcParams = Record<string, string | number | boolean | Date | null>;

export interface ProcResult<T> {
  rows: T[];
  /** RETURN value of the procedure (0 = success by convention). */
  returnValue: number;
  rowsAffected: number[];
}

async function bindAndExecute<T>(
  request: sql.Request,
  procName: string,
  params: ProcParams,
): Promise<sql.IProcedureResult<T>> {
  for (const [key, value] of Object.entries(params)) {
    request.input(key, value);
  }
  try {
    return await request.execute<T>(procName);
  } catch (err) {
    // ADR-0012: THROW 50001–50007 from procs → typed AppError; anything else
    // is logged server-side and surfaced as an opaque INTERNAL error.
    if (err instanceof sql.RequestError && typeof err.number === "number") {
      if (err.number >= 50001 && err.number <= 50999) {
        throw appErrorFromProc(err.number, err.message);
      }
    }
    console.error(`[db] ${procName} failed:`, err);
    if (isUnreachable(err)) {
      // The request may have run, so it is never repeated; the next one finds SQL Server up.
      void recoverDatabase(probes);
      throw new DatabaseUnavailableError();
    }
    throw new AppError("INTERNAL", "Database operation failed");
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
  const result = await bindAndExecute<T>(new sql.Request(tx), procName, params);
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
  await tx.begin();
  try {
    const out = await fn(tx);
    await tx.commit();
    return out;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // connection already dead — nothing to roll back
    }
    throw err;
  }
}

export { sql };
