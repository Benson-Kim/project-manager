import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

const sqlFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name).replace(/\\/g, "/");
    if (entry.isDirectory()) return sqlFiles(path);
    return entry.name.endsWith(".sql") ? [path] : [];
  });

const migrations = sqlFiles("db/migrations").sort();
const procs = sqlFiles("db/procs");

const lastMigrationMatching = (pattern: RegExp) =>
  migrations.filter((path) => pattern.test(read(path))).at(-1) ?? "";

const droppedTables = [
  ...new Set(
    migrations.flatMap((path) =>
      [...read(path).matchAll(/DROP TABLE (?:IF EXISTS )?app\.(\w+)/g)].map((m) => m[1]),
    ),
  ),
].filter(
  (table) =>
    lastMigrationMatching(new RegExp(String.raw`DROP TABLE (?:IF EXISTS )?app\.${table}\b`)) >
    lastMigrationMatching(new RegExp(String.raw`CREATE TABLE app\.${table}\b`)),
);

const droppedTablesUsedBy = (path: string) => {
  const text = read(path).replace(/--.*$/gm, "");
  return droppedTables.filter((table) => new RegExp(String.raw`app\.\[?${table}\b`).test(text));
};

describe("stored procedures", () => {
  it("finds the tables the migrations drop for good", () => {
    expect(droppedTables).toEqual(
      expect.arrayContaining(["KeyDeliverableRequirement", "ItResourceCategory", "ItResourceItem"]),
    );
  });

  it("never read or write a table a migration has dropped", () => {
    for (const path of procs) expect(droppedTablesUsedBy(path), path).toEqual([]);
  });

  it("put a literal hyphen first in a LIKE or PATINDEX character class", () => {
    for (const path of procs) {
      const trailing = read(path).match(/\[\^?[^[\]]+-\]/g) ?? [];
      expect(trailing, path).toEqual([]);
    }
  });
});

describe("seed and verify scripts", () => {
  it("never fill or count a table a migration has dropped", () => {
    for (const path of [...sqlFiles("db/seed"), ...sqlFiles("db/verify")]) {
      expect(droppedTablesUsedBy(path), path).toEqual([]);
    }
  });
});
