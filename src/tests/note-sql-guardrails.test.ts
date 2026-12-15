import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NOTE_PAGES_MAX,
  NOTE_REORDER_MAX,
  noteRowSchema,
  noteSectionRowSchema,
  noteTabRowSchema,
} from "@/modules/notes/schemas/note";

const FOLDERS = ["note", "note-tab", "note-section"];

const PROCS = new Map(
  FOLDERS.flatMap((folder) =>
    readdirSync(join("db/procs", folder))
      .filter((f) => f.endsWith(".sql"))
      .map((f) => [f.replace(/\.sql$/, ""), readFileSync(join("db/procs", folder, f), "utf8")]),
  ),
);

function sql(name: string): string {
  const text = PROCS.get(name);
  if (!text) throw new Error(`missing proc ${name}`);
  return text;
}

function afterBeginTran(name: string, needle: string | RegExp): boolean {
  const text = sql(name);
  const tran = text.indexOf("BEGIN TRAN");
  if (tran < 0) return false;
  const rest = text.slice(tran);
  return typeof needle === "string" ? rest.includes(needle) : needle.test(rest);
}

const NOTE_LOCK = /FROM app\.Note\b[^;]*WITH \(UPDLOCK, HOLDLOCK\)/;

const NOTE_FILE_PROCS = new Set([
  "usp_Note_AddFile",
  "usp_Note_CanAddFile",
  "usp_Note_GetFile",
  "usp_Note_ListFiles",
  "usp_Note_RemoveFile",
  "usp_Note_RenameFile",
]);

describe("note SQL guardrails", () => {
  it("finds every note proc", () => {
    expect([...PROCS.keys()].sort()).toEqual(
      [
        "usp_Note_AddFile",
        "usp_Note_AssertAccess",
        "usp_Note_CanAddFile",
        "usp_Note_Create",
        "usp_Note_Delete",
        "usp_Note_GetById",
        "usp_Note_GetFile",
        "usp_Note_GetWithTabs",
        "usp_Note_List",
        "usp_Note_ListFiles",
        "usp_Note_MoveToNotebook",
        "usp_Note_RemoveFile",
        "usp_Note_RenameFile",
        "usp_Note_Update",
        "usp_NoteTab_Create",
        "usp_NoteTab_Delete",
        "usp_NoteTab_GetById",
        "usp_NoteTab_List",
        "usp_NoteTab_Move",
        "usp_NoteTab_Reorder",
        "usp_NoteTab_Update",
        "usp_NoteSection_Create",
        "usp_NoteSection_Delete",
        "usp_NoteSection_Reorder",
        "usp_NoteSection_Ungroup",
        "usp_NoteSection_Update",
      ].sort(),
    );
  });

  it("asserts project access in every proc", () => {
    for (const [name, text] of PROCS) {
      if (NOTE_FILE_PROCS.has(name)) {
        expect(text, name).toContain("dbo.usp_Note_AssertAccess");
      } else {
        expect(text, name).toContain("dbo.usp_Project_AssertAccess");
      }
    }
  });

  it("lets every proc reach the project-less shared space (migration 039)", () => {
    for (const [name, text] of PROCS) {
      if (name === "usp_Note_List") continue;
      if (NOTE_FILE_PROCS.has(name)) {
        const assert = text.match(/EXEC dbo\.usp_Note_AssertAccess[^;]*;/)?.[0] ?? "";
        expect(assert, name).toMatch(/@NoteId\s*=\s*@NoteId\b/);
        continue;
      }
      const assert = text.match(/EXEC dbo\.usp_Project_AssertAccess[^;]*;/)?.[0] ?? "";
      expect(assert, name).toMatch(/@AllowProjectless\s*=\s*1/);
    }
    const list = sql("usp_Note_List");
    expect(list).toMatch(/ufn_AccessLevel_Resolve\(@ActorRole, @ActorUserId, n\.ProjectId, 1\)/);
    expect(list).toContain("AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)");
    expect(list).toContain("AND (@WithoutProject = 0 OR n.ProjectId IS NULL)");
    const migration = readFileSync("db/migrations/039_note_projectless.sql", "utf8");
    expect(migration).toMatch(/ALTER TABLE app\.Note ALTER COLUMN \[ProjectId\] INT NULL/);
    expect(migration).toContain("FOREIGN KEY ([ProjectId]) REFERENCES app.Project(ProjectId)");
  });

  // With @AllowProjectless = 1 a NULL project resolves to the shared space, so a project
  // notebook must never reach a check with NULL: the id comes from the live note row, a missing
  // row stops the proc, and nothing clears Note.ProjectId after create.
  it("checks the project of the live note row, so a project notebook never fails open", () => {
    for (const [name, text] of PROCS) {
      if (NOTE_FILE_PROCS.has(name)) {
        const asserts = text.match(/EXEC dbo\.usp_Note_AssertAccess[^;]*;/g) ?? [];
        expect(asserts, name).toHaveLength(1);
        expect(asserts[0], name).toMatch(/@NoteId\s*=\s*@NoteId\b/);
        if (
          name === "usp_Note_GetFile" ||
          name === "usp_Note_RemoveFile" ||
          name === "usp_Note_RenameFile"
        ) {
          const read =
            /SELECT @NoteId = l\.NoteId\b[^;]*FROM app\.NoteFile l\s+JOIN app\.FileAttachment f ON f\.FileAttachmentId = l\.FileAttachmentId\s+WHERE l\.FileAttachmentId = @FileAttachmentId AND f\.IsDeleted = 0;\s*IF @NoteId IS NULL\s+THROW 50001/.exec(
              text,
            );
          expect(read, name).not.toBeNull();
          expect(read!.index, name).toBeLessThan(text.indexOf("EXEC dbo.usp_Note_AssertAccess"));
        }
        continue;
      }
      const asserts = text.match(/EXEC dbo\.usp_Project_AssertAccess[^;]*;/g) ?? [];
      expect(asserts, name).toHaveLength(1);
      if (name === "usp_Note_Create" || name === "usp_Note_List") {
        expect(asserts[0], name).toMatch(/@ProjectId = @ProjectId\b/);
        continue;
      }
      if (name === "usp_Note_AssertAccess") {
        expect(asserts[0], name).toMatch(/@ProjectId = @ProjectId\b/);
        const read =
          /SELECT @ProjectId = ProjectId\s+FROM app\.Note\s+WHERE NoteId = @NoteId AND IsDeleted = 0;\s*IF @@ROWCOUNT = 0\s+THROW 50001/.exec(
            text,
          );
        expect(read, name).not.toBeNull();
        expect(read!.index, name).toBeLessThan(text.indexOf("EXEC dbo.usp_Project_AssertAccess"));
        continue;
      }
      expect(asserts[0], name).toMatch(/@ProjectId = @RowProjectId\b/);
      const read =
        /SELECT @RowProjectId = (?:n\.)?ProjectId\b[^;]*;\s*IF @@ROWCOUNT = 0\s+THROW 50001/.exec(
          text,
        );
      expect(read, name).not.toBeNull();
      const statement = read![0].slice(0, read![0].indexOf(";") + 1).replace(/\s+/g, " ");
      const fromNote =
        / FROM app\.Note(?: WITH \(UPDLOCK, HOLDLOCK\))? WHERE NoteId = @NoteId AND IsDeleted = 0;$/;
      const fromPage =
        / FROM app\.NoteTab AS t JOIN app\.Note AS n ON n\.NoteId = t\.NoteId AND n\.IsDeleted = 0 WHERE t\.NoteTabId = @NoteTabId AND t\.IsDeleted = 0;$/;
      const fromSection =
        / FROM app\.NoteSection AS s JOIN app\.Note AS n ON n\.NoteId = s\.NoteId AND n\.IsDeleted = 0 WHERE s\.NoteSectionId = @NoteSectionId AND s\.IsDeleted = 0;$/;
      expect(
        [fromNote, fromPage, fromSection].some((from) => from.test(statement)),
        `${name}: ${statement}`,
      ).toBe(true);
      expect(read!.index, name).toBeLessThan(text.indexOf("EXEC dbo.usp_Project_AssertAccess"));
    }
    for (const [name, text] of PROCS) {
      expect(text, name).not.toMatch(/UPDATE app\.Note\b(?:(?!;)[\s\S])*\[?ProjectId\]?\s*=/);
    }
    const migration = readFileSync("db/migrations/039_note_projectless.sql", "utf8");
    expect(migration).not.toMatch(/\bON\s+(?:DELETE|UPDATE)\b/i);
  });

  /**
   * Every proc that hands a row back must hand back every column its reader parses, or the read
   * fails at run time where no type check can see it (a page reorder once came back without the
   * page's layout).
   */
  it("hands back every column its reader parses", () => {
    const columns = (shape: Record<string, unknown>) => Object.keys(shape);
    const expectations: Array<[string[], string[]]> = [
      [
        [
          "usp_Note_Create",
          "usp_Note_GetById",
          "usp_Note_GetWithTabs",
          "usp_Note_List",
          "usp_Note_Update",
          "usp_Note_MoveToNotebook",
        ],
        columns(noteRowSchema.shape),
      ],
      [
        [
          "usp_NoteTab_Create",
          "usp_NoteTab_GetById",
          "usp_NoteTab_List",
          "usp_NoteTab_Move",
          "usp_NoteTab_Reorder",
          "usp_NoteTab_Update",
          "usp_Note_GetWithTabs",
        ],
        columns(noteTabRowSchema.shape),
      ],
      [
        ["usp_NoteSection_Create", "usp_NoteSection_Reorder", "usp_NoteSection_Update"],
        columns(noteSectionRowSchema.shape),
      ],
    ];
    for (const [procs, wanted] of expectations) {
      for (const name of procs) {
        const text = sql(name);
        for (const column of wanted) {
          expect(text.includes(column), `${name}: ${column}`).toBe(true);
        }
      }
    }
  });

  it("reads need Viewer, writes Contributor with their permission, deletes Manager", () => {
    for (const name of [
      "usp_Note_GetById",
      "usp_Note_GetWithTabs",
      "usp_Note_List",
      "usp_Note_ListFiles",
      "usp_Note_GetFile",
      "usp_NoteTab_GetById",
      "usp_NoteTab_List",
    ]) {
      expect(sql(name), name).toMatch(/@MinLevel\s*=\s*N'Viewer'/);
    }
    for (const name of [
      "usp_Note_Create",
      "usp_Note_Update",
      "usp_Note_MoveToNotebook",
      "usp_Note_CanAddFile",
      "usp_Note_AddFile",
      "usp_Note_RenameFile",
      "usp_Note_RemoveFile",
      "usp_NoteTab_Create",
      "usp_NoteTab_Update",
      "usp_NoteTab_Reorder",
      "usp_NoteTab_Move",
      "usp_NoteSection_Create",
      "usp_NoteSection_Update",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      const text = sql(name);
      expect(text, name).toMatch(/@MinLevel\s*=\s*N'Contributor'/);
      expect(text, name).toMatch(/@Permission\s*=\s*N'notes:(create|update)'/);
    }
    for (const name of ["usp_Note_Delete", "usp_NoteTab_Delete", "usp_NoteSection_Delete"]) {
      const text = sql(name);
      expect(text, name).toMatch(/@MinLevel\s*=\s*N'Manager'/);
      expect(text, name).toContain("@Permission = N'notes:delete'");
    }
  });

  it("names the permission that matches the verb", () => {
    for (const name of ["usp_Note_Create", "usp_NoteTab_Create", "usp_NoteSection_Create"]) {
      expect(sql(name), name).toContain("@Permission = N'notes:create'");
    }
    for (const name of [
      "usp_Note_Update",
      "usp_Note_CanAddFile",
      "usp_Note_AddFile",
      "usp_Note_RenameFile",
      "usp_Note_RemoveFile",
      "usp_NoteTab_Update",
      "usp_NoteTab_Reorder",
      "usp_NoteTab_Move",
      "usp_NoteSection_Update",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      expect(sql(name), name).toContain("@Permission = N'notes:update'");
    }
  });

  it("resolves a page's project through its parent note", () => {
    for (const name of [
      "usp_NoteTab_Create",
      "usp_NoteTab_GetById",
      "usp_NoteTab_Update",
      "usp_NoteTab_Delete",
      "usp_NoteTab_Reorder",
      "usp_NoteTab_Move",
      "usp_NoteSection_Create",
      "usp_NoteSection_Update",
      "usp_NoteSection_Delete",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      expect(sql(name), name).toMatch(/\b(FROM|JOIN) app\.Note\b/);
    }
  });

  it("soft-deletes a note's pages and tabs with the note", () => {
    const text = sql("usp_Note_Delete");
    for (const table of ["NoteTab", "NoteSection"]) {
      expect(
        afterBeginTran(
          "usp_Note_Delete",
          new RegExp(`UPDATE app\\.${table}\\b[\\s\\S]*?IsDeleted\\s*=\\s*1`),
        ),
        table,
      ).toBe(true);
    }
    expect(text).toMatch(/UPDATE app\.Note\b[\s\S]*?IsDeleted\s*=\s*1/);
  });

  it("removes a note's attachments with the note, each audited, so their quota frees", () => {
    const text = sql("usp_Note_Delete");
    expect(
      afterBeginTran(
        "usp_Note_Delete",
        /UPDATE f SET\s+IsDeleted\s*=\s*1[\s\S]*?OUTPUT inserted\.FileAttachmentId INTO @Removed\s+FROM app\.FileAttachment f\s+JOIN app\.NoteFile l ON l\.FileAttachmentId = f\.FileAttachmentId\s+WHERE l\.NoteId = @NoteId AND f\.IsDeleted = 0;/,
      ),
    ).toBe(true);
    expect(text).toMatch(
      /INSERT INTO audit\.AuditLog \(ActorUserId, Action, EntityName, EntityId(?:, ProjectId, EntityDisplayName)?, BeforeJson\)\s+SELECT @ActorUserId, N'Delete', N'app\.FileAttachment'[\s\S]*?FROM @Removed r/,
    );
    expect(text.indexOf("FROM @Removed r")).toBeLessThan(text.lastIndexOf("COMMIT"));
  });

  it("checks RowVer inside the transaction on every note and page update and delete", () => {
    for (const name of [
      "usp_Note_Update",
      "usp_Note_Delete",
      "usp_NoteTab_Update",
      "usp_NoteTab_Delete",
      "usp_NoteTab_Move",
      "usp_NoteSection_Update",
      "usp_NoteSection_Delete",
    ]) {
      expect(afterBeginTran(name, "AND CAST(RowVer AS BIGINT) = @RowVer"), name).toBe(true);
    }
  });

  it("searches titles and plain page text, never raw content, escaping LIKE wildcards", () => {
    const list = sql("usp_Note_List");
    expect(list).toContain("SearchText");
    expect(list).not.toMatch(/\[?Content\]?\s+LIKE/i);
    expect(list).toContain(
      "REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\\', N'\\\\'), N'%', N'\\%'), N'_', N'\\_'), N'[', N'\\[')",
    );
    const likes = list.match(/LIKE N'%'[^\n]*/g) ?? [];
    expect(likes.length).toBeGreaterThanOrEqual(2);
    for (const like of likes) expect(like).toContain("ESCAPE N'\\'");
    const pages = sql("usp_NoteTab_List");
    expect(pages).not.toMatch(/\[?Content\]?\s+LIKE/i);
  });

  it("locks the note row before reordering and validates the order JSON", () => {
    for (const name of [
      "usp_NoteTab_Reorder",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      const text = sql(name);
      const tran = text.indexOf("BEGIN TRAN");
      const lock = text.search(NOTE_LOCK);
      expect(tran, name).toBeGreaterThanOrEqual(0);
      expect(lock, name).toBeGreaterThan(tran);
      expect(text, name).toContain("@OrderJson");
      expect(text, name).toContain("ISJSON(@OrderJson)");
      expect(text, name).toContain("OPENJSON(@OrderJson)");
      expect(text, name).toContain("TRY_CAST(");
      expect(text, name).toMatch(new RegExp(`> ${NOTE_REORDER_MAX}\\b`));
      expect(text, name).toMatch(/THROW 50004, N'VALIDATION:/);
    }
  });

  it("caps a notebook at the pages a reorder can name, counted under the note lock", () => {
    expect(NOTE_REORDER_MAX).toBe(NOTE_PAGES_MAX);
    expect(
      afterBeginTran(
        "usp_NoteTab_Create",
        new RegExp(
          `WITH \\(UPDLOCK, HOLDLOCK\\)[\\s\\S]*COUNT\\(\\*\\) FROM app\\.NoteTab[^\\n]*>= ${NOTE_PAGES_MAX}\\b`,
        ),
      ),
    ).toBe(true);
    expect(
      afterBeginTran(
        "usp_NoteSection_Create",
        new RegExp(`WITH \\(UPDLOCK, HOLDLOCK\\)[\\s\\S]*@Pages >= ${NOTE_PAGES_MAX}\\b`),
      ),
    ).toBe(true);
    for (const name of ["usp_NoteTab_Create", "usp_NoteSection_Create"]) {
      expect(sql(name), name).toContain("THROW 50004, N'VALIDATION:A notebook holds at most");
    }
  });

  it("locks the note before adding, removing or moving a page or a tab", () => {
    for (const name of [
      "usp_NoteTab_Create",
      "usp_NoteTab_Delete",
      "usp_NoteTab_Move",
      "usp_NoteSection_Create",
      "usp_NoteSection_Delete",
    ]) {
      expect(afterBeginTran(name, NOTE_LOCK), name).toBe(true);
    }
  });

  // ADR-0053: a tabbed notebook keeps every page in a tab and every tab holding a page.
  it("keeps a tab's last page and a notebook's last tab", () => {
    for (const name of ["usp_NoteTab_Delete", "usp_NoteTab_Move"]) {
      expect(sql(name), name).toContain("THROW 50004, N'VALIDATION:A tab keeps at least one page'");
    }
    expect(sql("usp_NoteSection_Delete")).toContain(
      "THROW 50004, N'VALIDATION:A note keeps at least one tab'",
    );
    for (const name of ["usp_NoteTab_Create", "usp_NoteTab_Move"]) {
      expect(sql(name), name).toContain("THROW 50004, N'VALIDATION:Pick a tab of this note'");
    }
  });

  it("audits every tab write and page move inside its transaction", () => {
    for (const name of [
      "usp_NoteTab_Move",
      "usp_NoteSection_Create",
      "usp_NoteSection_Update",
      "usp_NoteSection_Delete",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      const text = sql(name);
      const audit = text.indexOf("INSERT INTO audit.AuditLog");
      expect(audit, name).toBeGreaterThan(text.indexOf("BEGIN TRAN"));
      expect(audit, name).toBeLessThan(text.lastIndexOf("COMMIT;"));
    }
  });

  it("builds no SQL from strings", () => {
    for (const [name, text] of PROCS) {
      expect(text, name).not.toMatch(/sp_executesql|EXEC(UTE)?\s*\(/i);
    }
  });

  it("returns the workspace's pages as JSON with null keys kept", () => {
    const workspace = sql("usp_Note_GetWithTabs");
    expect(workspace).toContain("FOR JSON PATH, INCLUDE_NULL_VALUES) AS TabsJson");
    expect(workspace).toContain("FOR JSON PATH, INCLUDE_NULL_VALUES) AS SectionsJson");
  });

  it("ties a page to a tab of its own notebook in migration 052", () => {
    const migration = readFileSync("db/migrations/052_note_sections.sql", "utf8").replace(
      /\s+/g,
      " ",
    );
    expect(migration).toContain("CONSTRAINT UQ_NoteSection_Note UNIQUE (NoteSectionId, NoteId)");
    expect(migration).toContain(
      "FOREIGN KEY (NoteSectionId, [NoteId]) REFERENCES app.NoteSection (NoteSectionId, [NoteId])",
    );
    expect(migration).not.toMatch(/\bON\s+(?:DELETE|UPDATE)\b/i);
  });

  it("adds the page search column in migration 026", () => {
    const migration = readFileSync("db/migrations/026_note_pages.sql", "utf8").replace(/\s+/g, " ");
    expect(migration).toMatch(/SearchText/);
    expect(migration).toMatch(/app\.NoteTab/);
  });

  it("checks access inside the transaction on every mutating note, page, and tab proc", () => {
    for (const name of [
      "usp_Note_AddFile",
      "usp_Note_CanAddFile",
      "usp_Note_RemoveFile",
      "usp_Note_RenameFile",
      "usp_Note_Update",
      "usp_Note_Delete",
      "usp_Note_MoveToNotebook",
      "usp_NoteTab_Create",
      "usp_NoteTab_Update",
      "usp_NoteTab_Move",
      "usp_NoteTab_Delete",
      "usp_NoteTab_Reorder",
      "usp_NoteSection_Create",
      "usp_NoteSection_Update",
      "usp_NoteSection_Delete",
      "usp_NoteSection_Reorder",
      "usp_NoteSection_Ungroup",
    ]) {
      const text = sql(name);
      const tran = text.indexOf("BEGIN TRAN");
      const assert = text.search(/EXEC dbo\.usp_(?:Note|Project)_AssertAccess/);
      expect(tran, name).toBeGreaterThan(-1);
      expect(assert, name).toBeGreaterThan(tran);
    }
  });

  it("tracks inline note images on NoteFile.IsInline and prunes orphaned ones with audits", () => {
    const addFile = sql("usp_Note_AddFile");
    expect(addFile).toContain("@IsInline");
    expect(addFile).toMatch(/IF ISNULL\(@IsInline, 0\) = 1 AND @IsFile = 0\s+THROW 50004/);
    expect(sql("usp_Note_ListFiles")).toMatch(
      /WHERE l\.NoteId = @NoteId AND l\.IsInline = 0 AND f\.IsDeleted = 0/,
    );
    expect(sql("usp_Note_GetFile")).not.toMatch(/IsInline/);

    for (const name of ["usp_NoteTab_Update", "usp_NoteTab_Delete", "usp_NoteSection_Delete"]) {
      const text = sql(name);
      expect(afterBeginTran(name, "DECLARE @Unshown"), name).toBe(true);
      expect(text, name).toContain("l.IsInline = 1");
      expect(text, name).toContain("N'?owner=note'");
      expect(text, name).toMatch(
        /SELECT @ActorUserId, N'Delete', N'app\.FileAttachment'[\s\S]*?FROM @Unshown r;/,
      );
      expect(text.indexOf("FROM @Unshown r"), name).toBeLessThan(text.lastIndexOf("COMMIT;"));
    }
  });
});
