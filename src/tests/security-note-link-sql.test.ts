import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CROSS_LINK_LIST_LIMIT,
  CROSS_LINK_MAX_PER_PROJECT,
  CROSS_LINK_MODULES,
  MAX_ENDPOINT_LABEL_LEN,
  MAX_LINK_NOTE_LEN,
  MAX_LINK_TITLE_LEN,
  MAX_PAGE_NOTE_LEN,
  PAGE_NOTE_MAX_PER_PROJECT,
} from "@/modules/cross-links/schemas/location";

const stripComments = (sql: string) =>
  sql
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, "");

const load = (dir: string) =>
  new Map(
    readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => [f.replace(/\.sql$/, ""), stripComments(readFileSync(join(dir, f), "utf8"))]),
  );

const NOTE = load("db/procs/page-note");
const LINK = load("db/procs/cross-link");
const ALL = new Map<string, string>([...NOTE, ...LINK]);
const MIGRATION = stripComments(
  readFileSync("db/migrations/097_cross_links_and_page_notes.sql", "utf8"),
);

const get = (m: Map<string, string>, name: string) => {
  const s = m.get(name);
  if (!s) throw new Error(`missing ${name}`);
  return s;
};

const moduleList = (text: string): string[] => {
  const m = text.match(/NOT IN \(([\s\S]*?)\)\s*THROW/i) ?? text.match(/IN \(([\s\S]*?)\)\s*\)/i);
  if (!m?.[1]) throw new Error("no module list");
  return [...m[1].matchAll(/N'([a-z-]+)'/g)].map((x) => x[1]!).sort();
};

const paramBlock = (text: string): string => {
  const m = text.match(/CREATE OR ALTER (?:PROCEDURE|FUNCTION)\s+\S+\s*\(?([\s\S]*?)\bAS\b/i);
  if (!m?.[1]) throw new Error("no params");
  return m[1];
};

const PUBLIC_PROCS = [
  "usp_PageNote_Create",
  "usp_PageNote_Update",
  "usp_PageNote_Delete",
  "usp_PageNote_GetById",
  "usp_PageNote_ListForLocation",
  "usp_CrossLink_Create",
  "usp_CrossLink_Update",
  "usp_CrossLink_Delete",
  "usp_CrossLink_GetById",
  "usp_CrossLink_ListForLocation",
];

describe("note and link SQL: no dynamic SQL, no concatenation into statements", () => {
  it("has no EXEC(...), sp_executesql, EXEC @variable or OPENJSON/STRING_SPLIT in any proc or the resolver", () => {
    for (const [name, text] of ALL) {
      expect(text, name).not.toMatch(/sp_executesql|\bEXEC(UTE)?\s*\(/i);
      expect(text, name).not.toMatch(/\bEXEC(UTE)?\s+@\w+\s*(;|\n|$)/i);
      expect(text, name).not.toMatch(/OPENJSON|STRING_SPLIT|OPENROWSET|OPENQUERY|QUOTENAME/i);
    }
    const resolver = stripComments(
      readFileSync("db/procs/cross-link/ufn_CrossLink_ResolveEndpoint.sql", "utf8"),
    );
    expect(resolver).not.toMatch(/sp_executesql|\bEXEC(UTE)?\b/i);
  });

  it("uses CONCAT only to name sp_getapplock resources", () => {
    for (const [name, text] of ALL) {
      if (name.startsWith("ufn_")) continue;
      const uses = text.match(/CONCAT\(/gi) ?? [];
      const lockNames =
        text.match(/DECLARE\s+@(?:Proj|Loc)(?:Lock|Key)\w*\s+NVARCHAR\(\d+\)\s*=\s*CONCAT\(/gi) ??
        [];
      expect(uses.length, name).toBe(lockNames.length);
    }
  });

  it("never puts a user value on the pattern side of LIKE", () => {
    for (const [name, text] of ALL) {
      expect(text, name).not.toMatch(/\bLIKE\s+@/i);
      expect(text, name).not.toMatch(/\bLIKE\s+(CONCAT|N'[^']*'\s*\+)/i);
    }
  });

  it("only ever uses a parameter as an operand, never as text of a statement (no + joining N'..' and @var)", () => {
    for (const [name, text] of ALL) {
      expect(text, name).not.toMatch(/N'[^']*'\s*\+\s*@/);
      expect(text, name).not.toMatch(/@\w+\s*\+\s*N'/);
    }
  });
});

describe("note and link SQL: actor, role and ownership never come from the caller", () => {
  it("no public proc accepts a role, creator, live project or orphan flag as a parameter", () => {
    for (const name of PUBLIC_PROCS) {
      const params = paramBlock(get(ALL, name));
      expect(params, name).not.toMatch(/@ActorRole\b/);
      expect(params, name).not.toMatch(/@CreatedBy\b/);
      expect(params, name).not.toMatch(/@Live\w*ProjectId\b/);
      expect(params, name).not.toMatch(/@AllowOrphan\b|@RequireMatch\b|@IsGlobalPersonal\b/);
    }
  });

  it("every proc that resolves a location reads the role from usp_User_GetActorRole", () => {
    for (const [name, text] of ALL) {
      if (name.startsWith("ufn_") || !/ufn_CrossLink_ResolveEndpoint\([^)]*@ActorRole/.test(text))
        continue;
      expect(text, name).toMatch(
        /EXEC\s+dbo\.usp_User_GetActorRole\s+@UserId\s*=\s*@ActorUserId\s*,\s*@Role\s*=\s*@ActorRole\s+OUTPUT/,
      );
    }
  });

  it("every proc in both folders resolves through the one resolver or its AssertAccess", () => {
    for (const [name, text] of ALL) {
      if (name.startsWith("ufn_")) continue;
      const viaResolver = text.includes("dbo.ufn_CrossLink_ResolveEndpoint");
      const viaAssert = /EXEC\s+dbo\.usp_(PageNote|CrossLink)_AssertAccess/.test(text);
      expect(viaResolver || viaAssert, name).toBe(true);
    }
  });

  it("creates store the live project the resolver returned, never the project the caller sent", () => {
    const noteCreate = get(NOTE, "usp_PageNote_Create");
    expect(noteCreate).toMatch(/VALUES\s*\(\s*@ModuleKey,\s*@LiveProjectId,/);
    expect(noteCreate).toMatch(/@RequireMatch\s*=\s*1/);
    const linkCreate = get(LINK, "usp_CrossLink_Create");
    expect(linkCreate).toMatch(/@EndAModule,\s*@LiveProjectA,/);
    expect(linkCreate).toMatch(/@EndBModule,\s*@LiveProjectB,/);
    expect(linkCreate.match(/@RequireMatch\s*=\s*1/g)).toHaveLength(4);
    expect(noteCreate).toMatch(/\)\s*VALUES\s*\([\s\S]*?@ActorUserId\s*\)/);
    expect(linkCreate).toMatch(
      /LinkTitle, NoteText, Color,[\s\S]*?CreatedBy\s*\)\s*VALUES[\s\S]*?@ActorUserId\s*\)/,
    );
  });

  it("creates re-check access once the locks are held and refuse when the place moved meanwhile", () => {
    const note = get(NOTE, "usp_PageNote_Create");
    const noteAfterLocks = note.slice(note.lastIndexOf("sp_getapplock"));
    expect(noteAfterLocks).toMatch(
      /EXEC\s+dbo\.usp_PageNote_AssertAccess[\s\S]*?@LiveProjectId\s*=\s*@CheckedProjectId\s+OUTPUT/,
    );
    expect(noteAfterLocks).toMatch(
      /ISNULL\(@CheckedProjectId,\s*-1\)\s*<>\s*ISNULL\(@LiveProjectId,\s*-1\)\s+THROW\s+50002/,
    );
    expect(noteAfterLocks.indexOf("THROW 50002")).toBeLessThan(
      noteAfterLocks.indexOf("INSERT INTO app.PageNote"),
    );

    const link = get(LINK, "usp_CrossLink_Create");
    const linkAfterLocks = link.slice(link.lastIndexOf("sp_getapplock"));
    expect(linkAfterLocks.match(/EXEC\s+dbo\.usp_CrossLink_AssertAccess/g)).toHaveLength(2);
    expect(linkAfterLocks).toMatch(/@LiveProjectId\s*=\s*@CheckedProjectA\s+OUTPUT/);
    expect(linkAfterLocks).toMatch(/@LiveProjectId\s*=\s*@CheckedProjectB\s+OUTPUT/);
    expect(linkAfterLocks).toMatch(
      /ISNULL\(@CheckedProjectA,\s*-1\)\s*<>\s*ISNULL\(@LiveProjectA,\s*-1\)\s+OR\s+ISNULL\(@CheckedProjectB,\s*-1\)\s*<>\s*ISNULL\(@LiveProjectB,\s*-1\)\s+THROW\s+50002/,
    );
    expect(linkAfterLocks.indexOf("THROW 50002")).toBeLessThan(
      linkAfterLocks.indexOf("INSERT INTO app.CrossLink"),
    );
  });

  it("the caps count each row by the project it lives in now, not by the project stored on it", () => {
    const note = get(NOTE, "usp_PageNote_Create");
    const noteCounts = note.slice(note.indexOf("DECLARE @LocCount"), note.indexOf("INSERT INTO"));
    expect(noteCounts.match(/ufn_CrossLink_ResolveEndpoint/g)).toHaveLength(2);
    expect(
      noteCounts.match(/ISNULL\(live\.LiveProjectId,\s*-1\)\s*=\s*ISNULL\(@LiveProjectId,\s*-1\)/g),
    ).toHaveLength(2);
    expect(noteCounts).not.toMatch(/pn\.ProjectId\s*=\s*@LiveProjectId/);

    const link = get(LINK, "usp_CrossLink_Create");
    const myLive = link.slice(
      link.indexOf("INSERT INTO @MyLive"),
      link.indexOf("DECLARE @CountEndA"),
    );
    expect(myLive).toMatch(/liveA\.LiveProjectId/);
    expect(myLive).toMatch(/liveB\.LiveProjectId/);
    expect(myLive).toMatch(/CROSS APPLY\s*\(\s*SELECT TOP \(1\) r\.LiveProjectId/);
    const counts = link.slice(
      link.indexOf("DECLARE @CountEndA"),
      link.indexOf("INSERT INTO app.CrossLink"),
    );
    expect(counts).not.toMatch(/FROM\s+app\.CrossLink/);
  });

  it("creator-only rows: every read of a note or link by id or location filters on the actor", () => {
    expect(get(NOTE, "usp_PageNote_ListForLocation")).toContain("pn.CreatedBy = @ActorUserId");
    const linkList = get(LINK, "usp_CrossLink_ListForLocation");
    expect(linkList.match(/cl\.CreatedBy\s*=\s*@ActorUserId/g)).toHaveLength(2);
    for (const name of [
      "usp_PageNote_GetById",
      "usp_PageNote_Update",
      "usp_PageNote_Delete",
      "usp_CrossLink_GetById",
      "usp_CrossLink_Update",
      "usp_CrossLink_Delete",
    ]) {
      const text = get(ALL, name);
      expect(text, name).toMatch(/@CreatedBy\s*=\s*@CreatedBy/);
    }
  });
});

describe("note and link SQL: access is checked before rows are returned", () => {
  it("page-note list resolves the location and returns an empty set before the row query", () => {
    const list = get(NOTE, "usp_PageNote_ListForLocation");
    const resolve = list.indexOf("FROM dbo.ufn_CrossLink_ResolveEndpoint(");
    const empty = list.search(
      /IF\s+@LocLevel\s+IS\s+NULL\s+BEGIN[\s\S]*?SELECT TOP \(0\)[\s\S]*?RETURN;\s*END;/i,
    );
    const assertAccess = list.indexOf("EXEC dbo.usp_PageNote_AssertAccess");
    const rows = list.indexOf("SELECT TOP (1000)");
    expect(resolve).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(resolve);
    expect(assertAccess).toBeGreaterThan(empty);
    expect(rows).toBeGreaterThan(assertAccess);
  });

  it("both list procs require every resolved end to be readable and never leak a project the actor cannot read", () => {
    const noteList = get(NOTE, "usp_PageNote_ListForLocation");
    expect(noteList).toContain("res.AccessLevel IS NOT NULL");
    const linkList = get(LINK, "usp_CrossLink_ListForLocation");
    expect(linkList.match(/resA\.AccessLevel IS NOT NULL/g)).toHaveLength(2);
    expect(linkList.match(/resB\.AccessLevel IS NOT NULL/g)).toHaveLength(2);
    expect(linkList).not.toMatch(
      /LEFT\s+(OUTER\s+)?JOIN[\s\S]{0,80}ufn_CrossLink_ResolveEndpoint/i,
    );
    expect(linkList).not.toMatch(/OUTER\s+APPLY[\s\S]{0,80}ufn_CrossLink_ResolveEndpoint/i);
  });

  it("the list procs pass the actor's own role and id to the resolver, for the location and for every row", () => {
    for (const [name, text] of [
      ["usp_PageNote_ListForLocation", get(NOTE, "usp_PageNote_ListForLocation")],
      ["usp_CrossLink_ListForLocation", get(LINK, "usp_CrossLink_ListForLocation")],
    ] as const) {
      const calls = text.match(/ufn_CrossLink_ResolveEndpoint\(([\s\S]*?)\)/g) ?? [];
      expect(calls.length, name).toBeGreaterThanOrEqual(2);
      for (const c of calls) expect(c, name).toMatch(/@ActorRole,\s*@ActorUserId\s*\)$/);
      expect(text, name).not.toMatch(/N'Admin'/);
    }
  });

  it("the Admin-role resolves in Create are only used to count the actor's own live rows for the caps", () => {
    const create = get(NOTE, "usp_PageNote_Create");
    const idx = create.indexOf("N'Admin'");
    expect(idx).toBeGreaterThan(-1);
    expect(create.slice(0, idx)).toMatch(/pn\.CreatedBy\s*=\s*@ActorUserId[\s\S]*$/);
    const link = get(LINK, "usp_CrossLink_Create");
    const myLive = link.slice(
      link.indexOf("INSERT INTO @MyLive"),
      link.indexOf("DECLARE @CountEndA"),
    );
    expect(myLive.match(/N'Admin'/g)).toHaveLength(2);
    expect(myLive).toMatch(
      /WHERE\s+cl\.IsDeleted\s*=\s*0\s+AND\s+cl\.CreatedBy\s*=\s*@ActorUserId/,
    );
    expect(link.replace(myLive, "")).not.toMatch(/N'Admin'/);
  });

  it("the list procs resolve the location's own live project", () => {
    const noteList = get(NOTE, "usp_PageNote_ListForLocation");
    expect(noteList).toMatch(
      /SELECT\s+@LiveLocProjectId\s*=\s*r\.LiveProjectId,\s*@LocLevel\s*=\s*r\.AccessLevel\s+FROM\s+dbo\.ufn_CrossLink_ResolveEndpoint\(\s*@ModuleKey,\s*@ProjectId,\s*@EntityId,\s*NULL,\s*NULL,\s*@ActorRole,\s*@ActorUserId\s*\)/,
    );
    const linkList = get(LINK, "usp_CrossLink_ListForLocation");
    expect(linkList).toMatch(
      /SELECT\s+@LiveLocProjectId\s*=\s*r\.LiveProjectId,\s*@LocLevel\s*=\s*r\.AccessLevel\s+FROM\s+dbo\.ufn_CrossLink_ResolveEndpoint\(\s*@ModuleKey,\s*@ProjectId,\s*@EntityId,\s*NULL,\s*NULL,\s*@ActorRole,\s*@ActorUserId\s*\)/,
    );
  });
});

describe("note and link SQL: NULL-safe project comparisons", () => {
  const guarded = [
    "usp_PageNote_ListForLocation",
    "usp_PageNote_Create",
    "usp_PageNote_AssertAccess",
    "usp_CrossLink_ListForLocation",
    "usp_CrossLink_AssertAccess",
  ];

  it("every AND/WHERE/IF comparison on a project id wraps both sides in ISNULL", () => {
    for (const name of guarded) {
      const lines = get(ALL, name)
        .split("\n")
        .filter(
          (l) => /^\s*(AND|OR|WHERE|IF)\b/i.test(l) && /Project\w*/.test(l) && /(=|<>|!=)/.test(l),
        );
      for (const line of lines) {
        if (/IS\s+(NOT\s+)?NULL/i.test(line) && !/ISNULL\(/i.test(line)) continue;
        if (/@LocLevel|@Found|@LockRes|@IsOrphan|@AllowOrphan|@RequireMatch/.test(line)) continue;
        expect(line, `${name}: ${line.trim()}`).toMatch(
          /ISNULL\([^()]*Project\w*[^()]*\)\s*(=|<>)\s*ISNULL\(/i,
        );
      }
    }
  });

  it("the list compares against the location's live project, never the requested one", () => {
    const list = get(LINK, "usp_CrossLink_ListForLocation");
    expect(list).toMatch(/@LocProjectId\s+INT\s*=\s*@LiveLocProjectId\s*;/i);
    expect(list).not.toMatch(/@LocProjectId\s+INT\s*=\s*CASE/i);
  });

  it("no filter ever compares a project to a bare -1 sentinel supplied by the caller", () => {
    for (const [name, text] of ALL) {
      expect(text, name).not.toMatch(/@\w*ProjectId\s*=\s*-1/);
      expect(text, name).not.toMatch(/@ProjectId\s*(=|<>)\s*0\b/);
    }
  });
});

describe("note and link SQL: one module allowlist everywhere", () => {
  it("both list procs, the table checks and the TypeScript enum name the same modules", () => {
    const expected = [...CROSS_LINK_MODULES].sort();
    expect(moduleList(get(NOTE, "usp_PageNote_ListForLocation"))).toEqual(expected);
    expect(moduleList(get(LINK, "usp_CrossLink_ListForLocation"))).toEqual(expected);
    const checks = [
      ...MIGRATION.matchAll(
        /CONSTRAINT\s+CK_\w+Module\w*\s+CHECK\s*\(\s*\w+\s+IN\s*\(([\s\S]*?)\)\s*\)/gi,
      ),
    ];
    expect(checks.length).toBeGreaterThanOrEqual(3);
    for (const c of checks) {
      expect([...c[1]!.matchAll(/N'([a-z-]+)'/g)].map((x) => x[1]!).sort()).toEqual(expected);
    }
  });

  it("the resolver has a branch for every module key and each branch is gated on its @ModuleKey", () => {
    const resolver = stripComments(
      readFileSync("db/procs/cross-link/ufn_CrossLink_ResolveEndpoint.sql", "utf8"),
    );
    for (const key of CROSS_LINK_MODULES) expect(resolver, key).toContain(`N'${key}'`);
    const gated =
      resolver.match(
        /IF\s+@ModuleKey\s*(?:=\s*N'[^']+'|IN\s*\([^)]*\))\s+INSERT\s+INTO\s+@Place\b/g,
      ) ?? [];
    expect(gated.length).toBeGreaterThan(0);
    expect(gated.length).toBe((resolver.match(/INSERT\s+INTO\s+@Place\b/g) ?? []).length);
  });

  it("the resolver stays out of its callers' plans, so a list compiles before the app stops waiting", () => {
    const resolver = stripComments(
      readFileSync("db/procs/cross-link/ufn_CrossLink_ResolveEndpoint.sql", "utf8"),
    );
    expect(resolver).toMatch(/RETURNS\s+@Place\s+TABLE\s*\(/);
    expect(resolver).not.toMatch(/RETURNS\s+TABLE\b|UNION ALL/);
    const drop = resolver.search(
      /IF\s+OBJECT_ID\(N'dbo\.ufn_CrossLink_ResolveEndpoint',\s*N'IF'\)\s+IS\s+NOT\s+NULL\s+DROP\s+FUNCTION/,
    );
    expect(drop).toBeGreaterThan(-1);
    expect(drop).toBeLessThan(resolver.indexOf("CREATE OR ALTER FUNCTION"));
  });

  it("every project-bound resolver branch refuses a soft-deleted project", () => {
    const resolver = stripComments(
      readFileSync("db/procs/cross-link/ufn_CrossLink_ResolveEndpoint.sql", "utf8"),
    );
    const branches = resolver.split(/INSERT\s+INTO\s+@Place\b/).slice(1);
    expect(branches.length).toBeGreaterThan(0);
    for (const b of branches) {
      if (/FROM\s+dbo\.ufn_AccessLevel_Resolve\(@ActorRole,\s*@ActorUserId,\s*NULL,\s*1\)/.test(b))
        continue;
      if (/app\.Project\s+\w*/.test(b)) expect(b).toMatch(/IsDeleted\s*=\s*0/);
    }
  });
});

describe("note and link SQL: widths, charsets and truncation", () => {
  const width = (text: string, col: string) => {
    const m = text.match(new RegExp(`${col}\\s+NVARCHAR\\((\\d+)\\)`, "i"));
    if (!m) throw new Error(`no width for ${col}`);
    return Number(m[1]);
  };

  it("proc parameters are as wide as the table columns, so nothing is silently cut short", () => {
    const create = paramBlock(get(NOTE, "usp_PageNote_Create"));
    expect(width(create, "@ModuleKey")).toBe(width(MIGRATION, "ModuleKey"));
    expect(width(create, "@AnchorKey")).toBe(width(MIGRATION, "AnchorKey"));
    expect(width(create, "@AnchorLabel")).toBe(width(MIGRATION, "AnchorLabel"));
    expect(width(create, "@Body")).toBe(width(MIGRATION, "Body"));
    const link = paramBlock(get(LINK, "usp_CrossLink_Create"));
    expect(width(link, "@EndAAnchorKey")).toBe(width(MIGRATION, "EndAAnchorKey"));
    expect(width(link, "@EndALabel")).toBe(width(MIGRATION, "EndALabel"));
    expect(width(link, "@LinkTitle")).toBe(width(MIGRATION, "LinkTitle"));
    expect(width(link, "@NoteText")).toBe(width(MIGRATION, "NoteText"));
  });

  it("the TypeScript limits never exceed a column width", () => {
    expect(MAX_PAGE_NOTE_LEN).toBeLessThanOrEqual(width(MIGRATION, "Body"));
    expect(MAX_ENDPOINT_LABEL_LEN).toBeLessThanOrEqual(width(MIGRATION, "AnchorLabel"));
    expect(MAX_LINK_TITLE_LEN).toBeLessThanOrEqual(width(MIGRATION, "LinkTitle"));
    expect(MAX_LINK_NOTE_LEN).toBeLessThanOrEqual(width(MIGRATION, "NoteText"));
  });

  it("the anchor key character set is the same in the procs, the table and TypeScript", () => {
    const pattern = "%[^-a-z0-9:_]%";
    expect(get(NOTE, "usp_PageNote_Create")).toContain(`LIKE N'${pattern}'`);
    expect(get(LINK, "usp_CrossLink_Create")).toContain(`LIKE N'${pattern}'`);
    expect(MIGRATION.match(/NOT LIKE N'%\[\^-a-z0-9:_\]%'/g)?.length).toBeGreaterThanOrEqual(3);
    expect(get(NOTE, "usp_PageNote_Create")).toMatch(
      /COLLATE Latin1_General_BIN2 LIKE N'%\[\^-a-z0-9:_\]%'/,
    );
  });

  it("every write that stores free text refuses markup with a binary-collation check", () => {
    for (const name of [
      "usp_PageNote_Create",
      "usp_PageNote_Update",
      "usp_CrossLink_Create",
      "usp_CrossLink_Update",
    ]) {
      expect(get(ALL, name), name).toMatch(/COLLATE Latin1_General_BIN2 LIKE N'%<\[A-Za-z!\/\]%'/);
    }
  });
});

describe("note and link SQL: grants survive a re-deploy", () => {
  it("the app role holds EXECUTE on the whole dbo schema, not on named objects", () => {
    const login = readFileSync("db/security/app-login.sql", "utf8");
    expect(login).toMatch(/GRANT EXECUTE ON SCHEMA::dbo TO app_executor/);
    for (const [name, text] of ALL) {
      expect(text, name).not.toMatch(/\bGRANT\b|\bDENY\b|\bREVOKE\b/i);
    }
  });
});

describe("note and link lists keep every row a user can create reachable", () => {
  it("the list limit covers the per-project cap, or the lists are newest first", () => {
    const noteList = get(NOTE, "usp_PageNote_ListForLocation");
    const linkList = get(LINK, "usp_CrossLink_ListForLocation");
    const noteNewestFirst = /ORDER BY\s+pn\.CreatedAtUtc\s+DESC/i.test(noteList);
    const linkNewestFirst = /ORDER BY\s+m\.CreatedAtUtc\s+DESC/i.test(linkList);
    expect(PAGE_NOTE_MAX_PER_PROJECT <= CROSS_LINK_LIST_LIMIT || noteNewestFirst).toBe(true);
    expect(CROSS_LINK_MAX_PER_PROJECT <= CROSS_LINK_LIST_LIMIT || linkNewestFirst).toBe(true);
  });
});

describe("note and link lists have an index on the owner", () => {
  const OWNER_INDEX = stripComments(
    readFileSync("db/migrations/099_cross_link_page_note_creator_index.sql", "utf8"),
  );
  const guarded = (name: string, table: string) => {
    const squeezed = OWNER_INDEX.replace(/\s+/g, " ");
    return squeezed
      .toLowerCase()
      .includes(
        `if not exists (select 1 from sys.indexes where name = n'${name}' and object_id = object_id(n'${table}')) create index ${name} on ${table} (createdby,`.toLowerCase(),
      );
  };

  it("creates both indexes once, led by the owner, over live rows only", () => {
    expect(guarded("IX_CrossLink_Creator", "app.CrossLink")).toBe(true);
    expect(guarded("IX_PageNote_Creator", "app.PageNote")).toBe(true);
    expect(OWNER_INDEX.match(/CREATE INDEX/gi)?.length).toBe(2);
    expect(OWNER_INDEX.match(/WHERE IsDeleted = 0;/gi)?.length).toBe(2);
    expect(OWNER_INDEX).not.toMatch(/\bDROP\b/i);
    // db-apply.sh runs sqlcmd without -d, so a migration that names no database
    // builds its objects in master. One USE, and only the application database.
    expect(OWNER_INDEX.match(/\bUSE\s+\w+/gi)).toEqual(["USE ProjectManager"]);
  });

  it("the lists filter by the same owner column the indexes lead with", () => {
    expect(get(NOTE, "usp_PageNote_ListForLocation")).toMatch(/CreatedBy\s*=\s*@ActorUserId/i);
    expect(get(LINK, "usp_CrossLink_ListForLocation")).toMatch(/CreatedBy\s*=\s*@ActorUserId/i);
  });
});

describe("the link list answers an unreadable location with nothing", () => {
  it("returns before the main query when the location does not resolve, as the note list does", () => {
    const list = get(LINK, "usp_CrossLink_ListForLocation");
    const early = list.search(
      /IF\s+@LocLevel\s+IS\s+NULL\s+BEGIN[\s\S]*?SELECT\s+TOP\s*\(0\)[\s\S]*?RETURN;\s*END;/i,
    );
    expect(early).toBeGreaterThan(-1);
    expect(early).toBeLessThan(list.search(/SELECT\s+TOP\s*\(1000\)/i));
    expect(list).not.toMatch(/CASE\s+WHEN\s+@LocLevel\s+IS\s+NULL/i);
  });
});
