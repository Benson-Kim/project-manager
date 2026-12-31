import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { projectSections } from "@/components/shell/project-sections";

/** Pages that deliberately carry no marker: they repeat other pages or only configure them. */
const UNMARKED = ["calendar", "financials/settings"];

const sql = readFileSync("db/procs/project/usp_Project_SectionMarkers.sql", "utf8");

describe("section markers procedure", () => {
  const listed = [...sql.matchAll(/\(N'([^']+)', (?:N'([^']+)'|NULL), N'[^']+'\)/g)].map(
    ([, segment, module]) => ({ segment: segment!, module }),
  );

  it("answers for every project page that is not deliberately unmarked", () => {
    expect(listed.map((row) => row.segment).sort()).toEqual(
      projectSections
        .map((section) => section.segment)
        .filter((segment) => !UNMARKED.includes(segment))
        .sort(),
    );
  });

  it("gates each page by the same module as the menu", () => {
    for (const { segment, module } of listed.filter((row) => row.segment !== "."))
      expect(projectSections.find((s) => s.segment === segment)?.module, segment).toBe(module);
  });

  it("requires access to the project and writes nothing", () => {
    expect(sql).toMatch(/EXEC dbo\.usp_Project_AssertAccess[\s\S]+@MinLevel = N'Viewer'/);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|MERGE)\s+app\./);
    expect(sql).not.toMatch(/INSERT INTO app\./);
  });

  it("never counts the reader's own changes and uses no row version", () => {
    expect(sql).not.toMatch(/RowVer/);
    expect(sql.match(/DATEDIFF_BIG/g)).toHaveLength(1);
    expect(sql).toMatch(/CASE WHEN x\.ChangedBy = @ActorUserId THEN 0\s+ELSE DATEDIFF_BIG/);
  });
});
