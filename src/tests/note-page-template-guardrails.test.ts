import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Page templates people own (ADR-0093). A template's HTML is shown to everyone it is shared with,
 * so it is sanitised on the server before every write, by the one repository that writes it; and
 * its procs keep the shape every write proc here keeps.
 */

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const REPOSITORY = "src/modules/notes/repository/page-templates.ts";
const SCHEMA = "src/modules/notes/schemas/page-template.ts";
const ACTIONS = "src/modules/notes/actions/page-templates.ts";
const PROCS = "db/procs/note-page-template";
const MIGRATION = "db/migrations/142_note_page_templates.sql";
const WRITES = ["usp_NotePageTemplate_Create", "usp_NotePageTemplate_Update"];

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** The statement from `execProc("<proc>"` to the call's closing `});`. */
function procCall(text: string, proc: string): string {
  const start = text.indexOf(`execProc("${proc}"`);
  expect(start, proc).toBeGreaterThan(-1);
  return text.slice(start, text.indexOf("});", start));
}

describe("template HTML is sanitised on the server before every write", () => {
  const repository = read(REPOSITORY);

  it("is written only by the page template repository", () => {
    const writers = sourceFiles("src")
      .filter((path) => !path.includes("/tests/"))
      .filter((path) => WRITES.some((proc) => read(path).includes(`"${proc}"`)));
    expect(writers).toEqual([REPOSITORY]);
  });

  it.each(WRITES)("%s receives the body through the sanitiser", (proc) => {
    expect(procCall(repository, proc)).toContain("Html: storedHtml(input.html)");
  });

  it("runs the server's sanitiser, then takes out pictures", () => {
    expect(repository).toContain('import { sanitizeRichText } from "@/lib/rich-text/sanitize";');
    expect(repository).toMatch(
      /function storedHtml\(html: string\): string \{\n\s+return withoutPictures\(sanitizeRichText\(html\)\);/,
    );
  });

  it("parses every saved body with the rich-text schema before an action runs", () => {
    const schema = read(SCHEMA);
    expect(schema).toMatch(/export const templateHtmlSchema = richTextSchema\(/);
    expect(schema).toContain("html: templateHtmlSchema,");
    expect(schema).not.toContain("z.unknown(");
    const actions = read(ACTIONS);
    expect(actions.startsWith('"use server";')).toBe(true);
    expect(actions.match(/permission: "notes:update"/g)).toHaveLength(4);
    expect(actions.match(/schema: \w+Schema,/g)).toHaveLength(4);
  });
});

describe("page template procs keep the write-proc shape", () => {
  const files = readdirSync(join(ROOT, PROCS)).filter((name) => name.endsWith(".sql"));
  const procs = Object.fromEntries(files.map((name) => [name, read(`${PROCS}/${name}`)]));
  const writers = ["Create", "Update", "Delete", "SetStarterHidden"].map(
    (verb) => `usp_NotePageTemplate_${verb}.sql`,
  );

  it("has every proc the feature needs", () => {
    expect(files.sort()).toEqual(
      [
        "ufn_NotePageTemplate_Visible.sql",
        "usp_NotePageTemplate_AssertFields.sql",
        "usp_NotePageTemplate_AssertWrite.sql",
        "usp_NotePageTemplate_List.sql",
        ...writers,
      ].sort(),
    );
  });

  it.each(files)("%s names its database and never builds SQL from text", (name) => {
    const sql = procs[name]!;
    expect(sql).toMatch(/^(--[^\n]*\n)*USE ProjectManager;\nGO\n/);
    expect(sql).not.toMatch(/sp_executesql|EXEC\s*\(\s*@|EXECUTE\s*\(\s*@/i);
  });

  it.each(writers)("%s writes in one audited transaction", (name) => {
    const sql = procs[name]!;
    expect(sql).toContain("SET XACT_ABORT ON;");
    expect(sql).toContain("BEGIN TRAN;");
    expect(sql).toContain("COMMIT;");
    expect(sql).toMatch(/INSERT INTO audit\.AuditLog \([^)]*ProjectId[^)]*EntityDisplayName/);
  });

  it.each(["usp_NotePageTemplate_Update.sql", "usp_NotePageTemplate_Delete.sql"])(
    "%s checks the row version and answers CONFLICT",
    (name) => {
      const sql = procs[name]!;
      expect(sql).toContain("EXEC internal.usp_NotePageTemplate_AssertWrite");
      expect(sql).toContain("CAST(RowVer AS BIGINT) = @RowVer");
      expect(sql).toContain("THROW 50002, N'CONFLICT:");
    },
  );

  it("never takes an owner from the caller: a template belongs to the session's user", () => {
    for (const name of writers) {
      const sql = procs[name]!;
      const parameters = sql.slice(
        sql.indexOf("CREATE OR ALTER PROCEDURE"),
        sql.indexOf("\nAS\nBEGIN"),
      );
      expect(parameters, name).toContain("@ActorUserId");
      expect(parameters, name).not.toContain("@OwnerUserId");
    }
    expect(procs["usp_NotePageTemplate_Create.sql"]).toContain(
      "@ActorUserId, @ProjectId, @ActorUserId);",
    );
  });

  it("asks the project for a Manager before sharing, and for read before listing", () => {
    expect(procs["usp_NotePageTemplate_Create.sql"]).toMatch(/@MinLevel = N'Manager'/);
    expect(procs["usp_NotePageTemplate_AssertWrite.sql"]).toMatch(/@MinLevel = N'Manager'/);
    expect(procs["usp_NotePageTemplate_List.sql"]).toMatch(
      /@MinLevel = N'Viewer', @Permission = N'notes:read'/,
    );
  });
});

describe("migration 142", () => {
  const sql = read(MIGRATION);

  it("runs again without harm", () => {
    expect(sql).toMatch(/^(--[^\n]*\n)*USE ProjectManager;\nGO\n/);
    expect(sql).toContain("IF OBJECT_ID(N'app.NotePageTemplate', N'U') IS NULL");
    expect(sql).toContain("IF OBJECT_ID(N'app.NotePageTemplateHiddenStarter', N'U') IS NULL");
    for (const index of ["UX_NotePageTemplate_PersonalName", "UX_NotePageTemplate_SharedName"]) {
      expect(sql).toContain(`name = N'${index}'`);
    }
  });

  it("caps what a template holds", () => {
    expect(sql).toMatch(/Name\s+NVARCHAR\(120\)/);
    expect(sql).toMatch(/Description\s+NVARCHAR\(300\)/);
    expect(sql).toMatch(/Title\s+NVARCHAR\(200\)/);
    expect(sql).toContain("LEN(Html) <= 100000");
  });
});
