import sql from "mssql";
import { isUnreachable, PROBE_TIMEOUT_MS, servedOneRequest } from "./db-probe";

export interface DbTarget {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

const CONNECT_ATTEMPTS = 3;

function openPool(
  target: DbTarget,
  database: string,
  maxConnections: number,
  timeoutMs?: number,
  // Backups / restores / migrations on a slow laptop can take minutes.
  requestTimeoutMs = timeoutMs ?? 30 * 60_000,
): Promise<sql.ConnectionPool> {
  return new sql.ConnectionPool({
    server: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database,
    options: { encrypt: true, trustServerCertificate: true },
    pool: { max: maxConnections, min: 0, idleTimeoutMillis: 30_000 },
    connectionTimeout: timeoutMs ?? 30_000,
    requestTimeout: requestTimeoutMs,
  }).connect();
}

/** A busy PC (just updated, antivirus scanning, low memory) — worth another try. Not a wrong password. */
function isTransient(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "ETIMEOUT" || code === "ESOCKET";
}

/**
 * Open a pool for desktop host tooling (schema apply, backup, restore, admin
 * bootstrap). The Next.js app itself keeps using src/lib/db.ts.
 */
export async function connect(
  target: DbTarget,
  database: string = target.database,
  maxConnections = 4,
  requestTimeoutMs?: number,
): Promise<sql.ConnectionPool> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openPool(target, database, maxConnections, undefined, requestTimeoutMs);
    } catch (err) {
      if (attempt >= CONNECT_ATTEMPTS || !isTransient(err)) throw err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}

/** Wait until SQL Server accepts our login (the service may still be starting). */
export async function waitForSql(target: DbTarget, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const pool = await openPool(target, "master", 1);
      await pool.close();
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`SQL Server did not accept connections within ${timeoutMs / 1000}s: ${msg}`);
}

/** Readiness the engine has to earn: one small request, not just a port and a login. */
export function servesRequests(target: DbTarget, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  return servedOneRequest(() => openPool(target, target.database, 1, timeoutMs), isUnreachable);
}

/** Bracket-quote an identifier (database names come from machine.json). */
export function quoteName(name: string): string {
  if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new Error("Invalid SQL Server identifier.");
  }
  return `[${name.replace(/]/g, "]]")}]`;
}

export { sql };
