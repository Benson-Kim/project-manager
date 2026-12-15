import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: the database scripts run on SQL Server 2019 as well as 2022. A script that uses a
 * 2022-only feature fails to create on 2019 and the feature behind it stops working there, with
 * nothing in the build saying so.
 */
const ROOTS = ["db/migrations", "db/procs", "db/functions", "db/seeds"];

function sqlFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sqlFiles(path);
    return entry.name.endsWith(".sql") ? [path] : [];
  });
}

/** The script with comments and string literals blanked, so only code is matched. */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/N?'(?:[^']|'')*'/g, "''");
}

const NEEDS_2022: Record<string, RegExp> = {
  "STRING_SPLIT with an ordinal":
    /\bSTRING_SPLIT\s*\((?:[^()]|\([^()]*\))*,(?:[^()]|\([^()]*\))*,/i,
  "GREATEST or LEAST": /\b(?:GREATEST|LEAST)\s*\(/i,
  "DATE_BUCKET, DATETRUNC or GENERATE_SERIES": /\b(?:DATE_BUCKET|DATETRUNC|GENERATE_SERIES)\s*\(/i,
  "IS [NOT] DISTINCT FROM": /\bIS\s+(?:NOT\s+)?DISTINCT\s+FROM\b/i,
  "JSON_OBJECT, JSON_ARRAY or JSON_PATH_EXISTS":
    /\b(?:JSON_OBJECT|JSON_ARRAY|JSON_PATH_EXISTS)\s*\(/i,
  "TRIM with LEADING, TRAILING or BOTH": /\bTRIM\s*\(\s*(?:LEADING|TRAILING|BOTH)\b/i,
  "LTRIM or RTRIM with a character list": /\b[LR]TRIM\s*\((?:[^(),]|\([^()]*\))*,/i,
  "IGNORE NULLS or RESPECT NULLS": /\b(?:IGNORE|RESPECT)\s+NULLS\b/i,
  "a named WINDOW clause": /\bWINDOW\s+\w+\s+AS\s*\(/i,
};

describe("database scripts run on SQL Server 2019", () => {
  const files = ROOTS.flatMap(sqlFiles);

  it("finds the scripts", () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it.each(Object.entries(NEEDS_2022))("no script uses %s", (_name, pattern) => {
    const offenders = files.filter((path) => pattern.test(code(path)));
    expect(offenders).toEqual([]);
  });

  it("recognises the forms it guards against", () => {
    expect(NEEDS_2022["STRING_SPLIT with an ordinal"]!.test("FROM STRING_SPLIT(@a, '', 1)")).toBe(
      true,
    );
    expect(
      NEEDS_2022["STRING_SPLIT with an ordinal"]!.test("FROM STRING_SPLIT(ISNULL(@a, ''), '')"),
    ).toBe(false);
    expect(NEEDS_2022["LTRIM or RTRIM with a character list"]!.test("LTRIM(RTRIM(@a))")).toBe(
      false,
    );
    expect(NEEDS_2022["LTRIM or RTRIM with a character list"]!.test("LTRIM(@a, '')")).toBe(true);
  });
});
