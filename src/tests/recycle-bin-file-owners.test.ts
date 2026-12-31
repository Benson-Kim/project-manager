import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const flat = (text: string) => text.replace(/\s+/g, " ");
const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  expect(from, start).toBeGreaterThan(-1);
  expect(to, end).toBeGreaterThan(from);
  return flat(text.slice(from, to));
};

const list = read("db/procs/recycle-bin/usp_RecycleBin_List.sql");
const restore = read("db/procs/recycle-bin/usp_RecycleBin_Restore.sql");
const projectDelete = between(
  read("db/procs/project/usp_Project_Delete.sql"),
  "DECLARE @RemovedFiles",
  "FROM @RemovedFiles",
);
const listFiles = between(list, "-- 41. FileAttachment", "-- 42.");
const restoreFiles = between(restore, "-- 41. app.FileAttachment", "-- 42.");
const restoreScope = between(restore, "DECLARE @Scope VARCHAR(10) = CASE @EntityName", "END;");

const linkTables = [
  "DailyActivityFile",
  "NoteFile",
  "FinancialDocumentFile",
  "WhiteboardFile",
  ...[
    ...read("db/migrations/137_pmo_universal_attachments.sql").matchAll(
      /CREATE TABLE app\.(\w+File) \(/g,
    ),
  ].map((m) => m[1]),
];

const scopedOwners = [
  ...read("db/migrations/128_pmo_external_rbac_visibility.sql").matchAll(
    /COL_LENGTH\(N'app\.(\w+)', N'VisibilityScope'\) IS NULL/g,
  ),
].map((m) => m[1]);

const ownerAlias = (sql: string, owner: string) => {
  const match = sql.match(new RegExp(`JOIN app\\.${owner} AS (\\w+) ON \\1\\.${owner}Id = `));
  expect(match, owner).not.toBeNull();
  return match![1];
};

describe("recycle bin file attachments", () => {
  it("finds every file link table", () => {
    expect(linkTables).toHaveLength(12);
    expect(scopedOwners.sort()).toEqual(["KeyDeliverable", "Meeting", "Note", "RiskIssue"]);
  });

  it.each(linkTables)("the list and the restore both know files linked through app.%s", (table) => {
    expect(listFiles).toContain(`LEFT JOIN app.${table} AS `);
    expect(restoreFiles).toContain(`LEFT JOIN app.${table} AS `);
  });

  it.each(linkTables)("deleting a project takes the files linked through app.%s", (table) => {
    expect(projectDelete).toContain(`FROM app.${table} AS `);
  });

  it("a whiteboard's picture is not offered on its own: it comes back with the whiteboard", () => {
    expect(listFiles).toContain("AND wbf.FileAttachmentId IS NULL");
    expect(restoreFiles).toContain("WHEN wbf.FileAttachmentId IS NOT NULL THEN 0");
    const board = between(restore, "-- 34. app.Whiteboard", "-- 35.");
    expect(board).toContain("EXEC dbo.usp_Whiteboard_SyncFiles");
    expect(board).toContain("@QuotaBytes = @QuotaBytes");
  });

  it("the list hides a file of an Internal record from an external member", () => {
    const scopes = scopedOwners.map((owner) => `${ownerAlias(listFiles, owner)}.VisibilityScope`);
    const apply = listFiles.match(
      /CROSS APPLY dbo\.ufn_Visibility_CanSee\(@ActorRole, @ActorUserId, @ProjectId, COALESCE\(([^)]*)\)\) AS vis/,
    );
    expect(apply).not.toBeNull();
    expect(
      apply![1]
        .split(",")
        .map((s) => s.trim())
        .sort(),
    ).toEqual(scopes.sort());
    expect(listFiles).toContain("AND vis.CanSee = 1");
  });

  it("the restore refuses a file of an Internal record to an external member", () => {
    const branch = between(restoreScope, "WHEN N'app.FileAttachment' THEN", ")");
    expect(branch).toContain("SELECT COALESCE(");
    const fileScope = restoreScope.slice(restoreScope.indexOf("WHEN N'app.FileAttachment'"));
    for (const owner of scopedOwners) {
      const alias = ownerAlias(fileScope, owner);
      expect(fileScope, owner).toContain(`${alias}.VisibilityScope`);
      expect(fileScope, owner).toContain(`LEFT JOIN app.${owner}File AS `);
    }
    expect(fileScope).toContain(
      "WHERE fa.FileAttachmentId = @EntityId AND fa.ProjectId = @ProjectId",
    );
  });
});
