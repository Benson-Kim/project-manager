import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FILE = "149_link_row_names.sql";
const sql = readFileSync(join(process.cwd(), "db/migrations", FILE), "utf8");
const updates = sql.split(/^UPDATE /m).slice(1);

describe("the tick box's word is taken off the row names already saved", () => {
  it("covers both ends of a link and a page note", () => {
    expect(updates.map((u) => u.match(/SET (\w+)/)?.[1])).toEqual([
      "EndALabel",
      "EndBLabel",
      "AnchorLabel",
    ]);
  });

  it("touches list rows only, and once: a record really called Select… keeps its name", () => {
    expect(sql).toContain(`MigrationId = N'${FILE}'`);
    for (const update of updates) {
      expect(update).toContain("@Applied = 0");
      expect(update).toContain("LIKE N'row:%'");
      expect(update).toContain("<> N'deliverables-gantt'");
    }
  });
});
