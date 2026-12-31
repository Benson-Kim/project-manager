import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const folder = join(process.cwd(), "db", "migrations");
const file = readdirSync(folder).find((name) => name.endsWith("_calendar_leavers.sql"));
const migration = readFileSync(join(folder, file ?? "missing"), "utf8");

describe("removing the calendars of accounts turned off earlier", () => {
  it("deletes the connections of inactive and deleted accounts, and no others", () => {
    expect(migration.match(/\bDELETE\b/g)).toHaveLength(1);
    expect(migration).toMatch(
      /DELETE c\s+OUTPUT [^;]+? INTO @Removed\s+FROM app\.CalendarConnection AS c\s+JOIN auth\.\[User\] AS u ON u\.UserId = c\.UserId\s+WHERE u\.IsActive = 0 OR u\.IsDeleted = 1;/,
    );
  });

  it("deletes and audits in one transaction, in one batch", () => {
    expect(migration).toMatch(
      /SET XACT_ABORT ON;\s+BEGIN TRAN;(?:(?!^GO$)[\s\S])*?DELETE c(?:(?!^GO$)[\s\S])*?INSERT INTO audit\.AuditLog(?:(?!^GO$)[\s\S])*?FROM @Removed AS r;\s+COMMIT;/m,
    );
  });
});
