import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Guardrail: who may write the mark of earlier use, and the one rule both writers follow. */
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const migration = () => {
  const name = readdirSync("db/migrations").find((file) => file.endsWith("_licence_kept.sql"));
  return read(join("db/migrations", name!));
};
const rule = (sql: string) =>
  sql
    .slice(sql.indexOf("AND EXISTS (SELECT 1 FROM auth.[User])"), sql.indexOf("INSERT app."))
    .replace(/\s+/g, " ")
    .trim();

describe("the mark of earlier use", () => {
  it("is read and written only through internal procedures", () => {
    for (const name of ["usp_LicenceKept_Get", "usp_LicenceKept_Record"]) {
      const source = read(join("db/procs/licence", `${name}.sql`));
      expect(source).toContain(`CREATE OR ALTER PROCEDURE internal.${name}`);
      expect(source).not.toMatch(/\bGRANT\b/);
    }
  });

  it("follows the same rule in the migration and the procedure", () => {
    const procedure = read("db/procs/licence/usp_LicenceKept_Record.sql");
    expect(rule(migration())).toContain("app.LicenceState");
    expect(rule(procedure)).toBe(rule(migration()));
  });

  it("finds no account in a new installation, as no migration makes one", () => {
    for (const name of readdirSync("db/migrations")) {
      const sql = read(join("db/migrations", name));
      expect(sql, name).not.toMatch(/INSERT\s+(INTO\s+)?auth\.\[User\]/i);
    }
  });
});
