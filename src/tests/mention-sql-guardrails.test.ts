import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const flat = (text: string) => text.replace(/\s+/g, " ");

const SET = read("db/procs/mention/usp_Mention_Set.sql");
const LIST = read("db/procs/mention/usp_Mention_ListForMe.sql");
const MIGRATION = read("db/migrations/106_mentions.sql");

/**
 * Guardrail: a mention must never address somebody on a project the writer
 * cannot see, and must never show a reader a project they cannot open. Both
 * halves are enforced in SQL, so both are asserted here.
 */
describe("mention SQL guardrails", () => {
  it("writes a mention only for a live stakeholder of the record's own project", () => {
    expect(flat(SET)).toContain(
      "WHERE NOT EXISTS (SELECT 1 FROM app.Stakeholder AS s WITH (UPDLOCK, HOLDLOCK) " +
        "WHERE s.StakeholderId = w.StakeholderId AND s.ProjectId = @ProjectId AND s.IsDeleted = 0)",
    );
  });

  it("checks the writer's access to that project before it writes anything", () => {
    expect(SET).toContain("EXEC dbo.usp_Project_AssertAccess");
    expect(SET).toContain("@MinLevel = N'Contributor'");
    expect(SET.indexOf("usp_Project_AssertAccess")).toBeLessThan(SET.indexOf("BEGIN TRAN"));
  });

  it("takes the rows a record no longer names off it", () => {
    expect(flat(SET)).toContain(
      "AND NOT EXISTS (SELECT 1 FROM @Wanted AS w WHERE w.StakeholderId = m.StakeholderId)",
    );
  });

  it("caps how many people one record may name", () => {
    expect(SET).toContain("A record may name at most 200 people");
  });

  it("lists a mention only to the person it names, by key and never by email (ADR-0083)", () => {
    expect(flat(LIST)).toContain(
      "JOIN app.Person AS pe ON pe.PersonId = s.PersonId AND pe.UserId = @ActorUserId AND pe.IsDeleted = 0",
    );
    expect(LIST).not.toMatch(/EmailAddress|@Email\b/);
  });

  it("lists a mention only from a project that reader can still open", () => {
    expect(flat(LIST)).toContain(
      "CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.[ProjectId], 0) AS a",
    );
    expect(flat(LIST)).toContain("WHERE m.IsDeleted = 0 AND a.AccessLevel IS NOT NULL");
  });

  it("reads the actor's role from the one proc that may give it", () => {
    expect(LIST).toContain("EXEC dbo.usp_User_GetActorRole");
  });

  it("leaves deleted projects, meetings and people out", () => {
    expect(flat(LIST)).toContain(
      "JOIN app.Project AS p ON p.ProjectId = m.[ProjectId] AND p.IsDeleted = 0",
    );
    expect(flat(LIST)).toContain("s.IsDeleted = 0");
  });

  it("keeps one live row per person per record", () => {
    expect(flat(MIGRATION)).toContain(
      "CREATE UNIQUE INDEX UX_Mention_Record_Stakeholder ON app.Mention " +
        "([EntityName], [EntityId], [StakeholderId]) WHERE IsDeleted = 0",
    );
  });

  it("is idempotent, so it can be run again at release", () => {
    expect(MIGRATION).toContain("IF OBJECT_ID(N'app.Mention', N'U') IS NULL");
    expect(MIGRATION.match(/IF NOT EXISTS \(SELECT 1 FROM sys\.indexes/g) ?? []).toHaveLength(2);
  });
});
