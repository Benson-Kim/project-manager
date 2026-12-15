import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/\s+/g, " ");

const migration = read("db/migrations/148_time_off_several_entries_a_day.sql");
const create = read("db/procs/non-working-day/usp_NonWorkingDay_Create.sql");
const capacity = read("db/procs/non-working-day/usp_NonWorkingDay_ListTeamCapacity.sql");
const merge = read("db/procs/person/usp_Person_Merge.sql");
const dialog = readFileSync(
  "src/modules/todo-items/components/non-working-days-dialog.tsx",
  "utf8",
);

describe("several time-off entries for one person on one day", () => {
  it("drops both one-entry-a-day indexes and keeps plain ones for the lookups", () => {
    expect(migration).toContain("DROP INDEX UX_NonWorkingDay_Person_Date ON app.NonWorkingDay");
    expect(migration).toContain("DROP INDEX UX_NonWorkingDay_User_Date ON app.NonWorkingDay");
    expect(migration).toContain(
      "CREATE INDEX IX_NonWorkingDay_Person_Date ON app.NonWorkingDay (PersonId, [Date])",
    );
    expect(migration).toContain(
      "CREATE INDEX IX_NonWorkingDay_User_Date ON app.NonWorkingDay (UserId, [Date])",
    );
    expect(migration).not.toMatch(/CREATE UNIQUE INDEX/);
    expect(migration).not.toContain("UX_NonWorkingDay_Holiday_Date");
  });

  it("skips only an entry that is already there, and still one holiday a date", () => {
    expect(create).toContain("AND d.DayKind = @DayKind");
    expect(create).toContain("AND ISNULL(d.Note, N'') = ISNULL(@Note, N'')");
    expect(create).toContain(
      "(@PersonId IS NULL AND @OwnerUserId IS NULL AND d.UserId IS NULL AND d.PersonId IS NULL)",
    );
  });

  it("counts a person away once a day however many entries they have", () => {
    expect(capacity).toContain("SELECT DISTINCT t.PersonId, t.DisplayName, d.[Date]");
  });

  it("merging two people drops only the entries both already have", () => {
    expect(merge).toContain(
      "t.[Date] = d.[Date] AND t.IsDeleted = 0 AND t.DayKind = d.DayKind AND ISNULL(t.Note, N'') = ISNULL(d.Note, N'')",
    );
  });

  it("lets a marked day be picked again and takes entries off from the list", () => {
    expect(dialog).not.toMatch(/filter\(\(d\) => !marked\.has\(d\)\)/);
    expect(dialog).toContain('data-testid="non-working-entries"');
    expect(dialog).toMatch(
      /data-testid="non-working-marked"[\s\S]{0,120}onClick=\{\(\) => remove\(entry\)\}/,
    );
  });
});
