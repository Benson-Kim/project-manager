import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calendarSyncFaults } from "@/lib/messages/calendar";

const folder = join(process.cwd(), "db", "migrations");
const file = readdirSync(folder).find((name) => name.endsWith("_calendar_reconnect.sql"));
const migration = readFileSync(join(folder, file ?? "missing"), "utf8");

const rules = [...migration.matchAll(/WHEN LastError (?:LIKE|=) N'([^']*)' THEN N'(\w+)'/g)].map(
  ([, like, kind]) => ({ kind, matches: new RegExp(`^${like.split("%").join(".*")}$`) }),
);

describe("errors stored before their kind was", () => {
  it.each(Object.entries(calendarSyncFaults))(
    "gives the %s sentence its kind",
    (kind, sentence) => {
      const stored = typeof sentence === "string" ? sentence : sentence("Outlook Calendar");
      expect(rules.filter((rule) => rule.matches.test(stored)).map((rule) => rule.kind)).toEqual([
        kind,
      ]);
    },
  );
});
