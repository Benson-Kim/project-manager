import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = readFileSync(path.join(__dirname, "..", "setup", "provision.ps1"), "utf8");

describe("Repair while a restore is unfinished", () => {
  it("does not test the web login against a database only its owner may open", () => {
    const asks = script.indexOf("SELECT user_access_desc FROM sys.databases");
    const falls = script.indexOf("$webDatabase = 'master'", asks);
    const connects = script.indexOf("$webCs = ", falls);
    expect(asks).toBeGreaterThan(-1);
    expect(script.slice(asks, falls)).toContain("-eq 'RESTRICTED_USER'");
    expect(falls).toBeGreaterThan(asks);
    expect(script.slice(connects, script.indexOf("\n", connects))).toContain(
      "Database=$webDatabase;User ID=$WebLogin",
    );
  });
});
