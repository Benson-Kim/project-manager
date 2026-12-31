/**
 * What the tests against a real SQL Server share:
 *
 *   PM_TEST_SQL_HOST / PM_TEST_SQL_PORT / PM_TEST_SQL_USER / PM_TEST_SQL_PASSWORD
 *   PM_TEST_BACKUP_DIR  — folder the SQL Server service account can write to
 */
import { connect, type DbTarget } from "../db";

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name}`);
  return v;
}

export function testTarget(database: string): DbTarget {
  return {
    host: env("PM_TEST_SQL_HOST"),
    port: Number(env("PM_TEST_SQL_PORT")),
    user: env("PM_TEST_SQL_USER"),
    password: env("PM_TEST_SQL_PASSWORD"),
    database,
  };
}

export function sqlOn(target: DbTarget) {
  const query = async (sqlText: string, database: string) => {
    const pool = await connect(target, database, 1);
    try {
      return await pool.request().query(sqlText);
    } finally {
      await pool.close();
    }
  };
  return {
    async exec(sqlText: string, database = target.database): Promise<void> {
      await query(sqlText, database);
    },
    async scalar<T>(sqlText: string, database = target.database): Promise<T> {
      const { recordset } = await query(sqlText, database);
      return Object.values(recordset[0] as Record<string, unknown>)[0] as T;
    },
  };
}
