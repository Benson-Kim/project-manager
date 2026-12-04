import { connect, sql, type DbTarget } from "./db";

/**
 * The read-only half of the schema story (ADR-0082). Applying migrations is a
 * deploy step (db-deploy.ts); start-up only asks one question — "has this
 * build's schema been deployed to this database?" — and never writes.
 *
 * The answer is a single row in app.SchemaMigrations, written by the deploy
 * step after a complete, successful apply. A stamp rather than a hash of the
 * bundled files: it costs one indexed lookup instead of reading 496 proc files
 * and every sys.sql_modules definition, and it cannot drift from what was
 * actually applied, because only a finished apply writes it.
 */
export function schemaStampId(appVersion: string): string {
  return `schema@${appVersion}`;
}

export type SchemaState =
  /** This build's schema is deployed: the app may open the database. */
  | { kind: "current" }
  /** The database is there but was last deployed by another build, or never. */
  | { kind: "stale"; deployed: string | null }
  /** The database itself is not there yet (a PC that was never provisioned). */
  | { kind: "absent" }
  /** The engine could not be asked. Start-up treats this as its own failure. */
  | { kind: "unreachable"; error: unknown };

const STAMP_QUERY =
  "IF OBJECT_ID(N'app.SchemaMigrations', N'U') IS NULL " +
  "SELECT CAST(NULL AS NVARCHAR(255)) AS MigrationId WHERE 1 = 0 " +
  "ELSE SELECT MigrationId FROM app.SchemaMigrations WHERE MigrationId LIKE N'schema@%'";

export interface SchemaStateDeps {
  /** Seam for the tests; defaults to a real pool. */
  open?: (target: DbTarget, database: string) => Promise<sql.ConnectionPool>;
}

/**
 * Read-only: no DDL, no backup, no write of any kind, so a database this build
 * must not touch yet is left exactly as it was found.
 */
export async function readSchemaState(
  target: DbTarget,
  appVersion: string,
  deps: SchemaStateDeps = {},
): Promise<SchemaState> {
  const open = deps.open ?? ((t, database) => connect(t, database, 1));
  const wanted = schemaStampId(appVersion);
  let pool: sql.ConnectionPool;
  try {
    pool = await open(target, target.database);
  } catch (err) {
    return (await databaseExists(target, open))
      ? { kind: "unreachable", error: err }
      : { kind: "absent" };
  }
  try {
    const r = await pool.request().query<{ MigrationId: string }>(STAMP_QUERY);
    const stamps = r.recordset.map((row) => row.MigrationId).filter(Boolean);
    if (stamps.includes(wanted)) return { kind: "current" };
    return { kind: "stale", deployed: stamps[0] ?? null };
  } catch (err) {
    return { kind: "unreachable", error: err };
  } finally {
    await pool.close();
  }
}

/**
 * Only asked once the database connection has failed, to tell "never set up"
 * apart from "the engine is unwell" — two different things to tell the user.
 */
async function databaseExists(
  target: DbTarget,
  open: (target: DbTarget, database: string) => Promise<sql.ConnectionPool>,
): Promise<boolean> {
  let master: sql.ConnectionPool;
  try {
    master = await open(target, "master");
  } catch {
    return true; // The engine is unreachable; that is not a missing database.
  }
  try {
    const r = await master
      .request()
      .input("db", sql.NVarChar, target.database)
      .query<{ exists: number }>(
        "SELECT CASE WHEN DB_ID(@db) IS NULL THEN 0 ELSE 1 END AS [exists]",
      );
    return r.recordset[0].exists === 1;
  } catch {
    return true;
  } finally {
    await master.close();
  }
}

/** One line for the log and for support; never shown to the user as it is. */
export function describeSchemaState(state: SchemaState): string {
  switch (state.kind) {
    case "current":
      return "up to date";
    case "stale":
      return state.deployed ? `last deployed as ${state.deployed}` : "never deployed";
    case "absent":
      return "no database on this PC";
    case "unreachable":
      return "the database could not be read";
  }
}
