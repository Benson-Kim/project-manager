import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A to-do keeps no status until someone picks one, and the app reads that as open
 * (isClosedStatus(null) === false). In T-SQL a bare "Status NOT IN (...)" is UNKNOWN for
 * such a row, so it drops out — which is how alerts set on ordinary to-dos stopped
 * reaching the bell, the calendar and the alarm. Every proc that asks whether a to-do is
 * still open must say so for a missing status too.
 */
const CLOSED = "[Status] NOT IN (N'Completed', N'Cancelled')";

function sqlFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) found.push(...sqlFiles(full));
    else if (name.endsWith(".sql")) found.push(full);
  }
  return found;
}

describe("a to-do with no status counts as open", () => {
  it("is never dropped by a bare NOT IN", () => {
    const root = join(process.cwd(), "db", "procs");
    const offenders: string[] = [];
    for (const file of sqlFiles(root)) {
      const sql = readFileSync(file, "utf8");
      for (let at = sql.indexOf(CLOSED); at !== -1; at = sql.indexOf(CLOSED, at + 1)) {
        const predicate = sql.slice(Math.max(0, at - 160), at);
        if (!predicate.includes("[Status] IS NULL")) {
          offenders.push(`${file.slice(root.length + 1)}: ${sql.slice(0, at).split("\n").length}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
