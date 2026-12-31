import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHARED_SPACE_ENTITIES } from "@/lib/custom-columns/register";

/**
 * Guardrail: the shared space — the records that belong to no project — is a space of its own, and
 * three things have to hold together for it or a whiteboard, a column name or a cell silently
 * belongs nowhere.
 *
 *   1. Every proc that works in it passes @AllowProjectless = 1, or the shared space is refused.
 *   2. Nowhere does a NULL project stand in for "the row is missing": a row with no project is a
 *      real row, so its own existence has to say it was found.
 *   3. A space is compared NULL-safely. `ProjectId = @ProjectId` is never true for the shared
 *      space, so a plain comparison would answer with nothing at all and a write would collide
 *      with every other space's names.
 *
 * And in the schema: a composite foreign key is not checked when any of its columns is NULL, so the
 * cell and option keys stand on ProjectKey (migration 110), never on a nullable ProjectId.
 */

const COLUMN_FOLDERS: Record<string, string> = {
  DailyActivity: "daily-activity",
  TodoItem: "todo-item",
};

const read = (folder: string, name: string) =>
  readFileSync(join("db/procs", folder, `${name}.sql`), "utf8");

const procsIn = (folder: string, match: RegExp) =>
  readdirSync(join("db/procs", folder))
    .filter((file) => file.endsWith(".sql") && match.test(file))
    .map((file) => [file.replace(/\.sql$/, ""), read(folder, file.replace(/\.sql$/, ""))] as const);

/** Internal helpers assert no access of their own; their callers have already done it. */
const INTERNAL = /_(AssertName|LockSpace|SyncFiles)$/;

/** Asks one of two levels, by whether the actor made the row; proc-access-levels pins both. */
const MAKER_BRANCHED = new Set(["usp_Whiteboard_Delete"]);

const spaceProcs: (readonly [string, string])[] = [
  ...procsIn("whiteboard", /^usp_Whiteboard_/),
  ...SHARED_SPACE_ENTITIES.flatMap((entity) =>
    procsIn(COLUMN_FOLDERS[entity]!, new RegExp(`^usp_${entity}(Column|ColumnOption|Label|Cell)_`)),
  ),
];

describe("the shared space in SQL (migrations 109, 110)", () => {
  it("has procs to check", () => {
    expect(spaceProcs.length).toBeGreaterThan(30);
  });

  it("lets every proc reach the shared space", () => {
    for (const [name, text] of spaceProcs) {
      if (INTERNAL.test(name)) {
        expect(text, name).not.toContain("usp_Project_AssertAccess");
        continue;
      }
      const asserts = text.match(/EXEC dbo\.usp_Project_AssertAccess[^;]*;/g) ?? [];
      expect(asserts, name).toHaveLength(MAKER_BRANCHED.has(name) ? 2 : 1);
      for (const call of asserts) expect(call, name).toMatch(/@AllowProjectless\s*=\s*1/);
    }
  });

  it("never reads a missing project as a missing row", () => {
    for (const [name, text] of spaceProcs) {
      expect(text, name).not.toMatch(/IF @(Row)?ProjectId IS NULL\s*\n\s*THROW 50001/);
    }
  });

  it("compares a space NULL-safely wherever a proc narrows to one", () => {
    for (const [name, text] of spaceProcs) {
      // A column named ProjectId, not the @ProjectId that a proc passes on to another proc.
      // A quota names both cases itself: the project's files, or one person's where there is none.
      const narrowing = text.replaceAll("@ProjectId IS NOT NULL AND ProjectId = @ProjectId", "");
      expect(narrowing, name).not.toMatch(/(?:^|[^@\w])(?:\w+\.)?ProjectId\s*=\s*@ProjectId\b/m);
    }
  });

  it("locks the space itself, not a project row that the shared space does not have", () => {
    for (const [name, text] of spaceProcs) {
      expect(text, name).not.toMatch(/FROM app\.Project WITH \(UPDLOCK, HOLDLOCK\)/);
    }
    for (const lock of [
      "usp_Whiteboard_LockSpace",
      ...SHARED_SPACE_ENTITIES.map((entity) => `usp_${entity}Column_LockSpace`),
    ]) {
      const folder = lock.startsWith("usp_Whiteboard")
        ? "whiteboard"
        : COLUMN_FOLDERS[lock.slice("usp_".length).replace(/Column_LockSpace$/, "")]!;
      const text = read(folder, lock);
      expect(text, lock).toContain("sp_getapplock");
      expect(text, lock).toMatch(/IF @@TRANCOUNT = 0/);
    }
  });

  it("keeps the cell and option keys checked, on ProjectKey rather than a nullable ProjectId", () => {
    const migration = readFileSync("db/migrations/110_projectless_custom_columns.sql", "utf8");
    for (const entity of SHARED_SPACE_ENTITIES) {
      for (const table of [
        `app.${entity}`,
        `app.${entity}Column`,
        `app.${entity}ColumnOption`,
        `app.${entity}Cell`,
      ]) {
        expect(migration, table).toContain(
          `ALTER TABLE ${table} ADD ProjectKey AS ISNULL(ProjectId, 0) PERSISTED NOT NULL`,
        );
      }
      for (const fk of [
        `FK_${entity}Cell_Column`,
        `FK_${entity}ColumnOption_Column`,
        `FK_${entity}Cell_${entity === "TodoItem" ? "TodoItem" : "DailyActivity"}`,
      ]) {
        const added = migration.slice(migration.indexOf(`ADD CONSTRAINT ${fk}\n`));
        expect(added.slice(0, 400), fk).toContain("ProjectKey)");
      }
      expect(migration, entity).toContain(
        `ALTER TABLE app.${entity}Cell ALTER COLUMN ProjectId INT NULL`,
      );
    }
  });

  it("makes a whiteboard's project optional, keeping its key and its unique name", () => {
    const migration = readFileSync("db/migrations/109_whiteboard_projectless.sql", "utf8");
    expect(migration).toContain("ALTER TABLE app.Whiteboard ALTER COLUMN ProjectId INT NULL");
    expect(migration).toContain(
      "ADD CONSTRAINT FK_Whiteboard_Project FOREIGN KEY (ProjectId) REFERENCES app.Project (ProjectId)",
    );
    expect(migration).toContain("ON app.Whiteboard (ProjectId, Name) WHERE IsDeleted = 0");
  });
});
