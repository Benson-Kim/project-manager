import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";

const root = path.join(__dirname, "..", "..");
const script = fs
  .readFileSync(path.join(root, "electron/setup/provision.ps1"), "utf8")
  .replaceAll("\r\n", "\n");

function fn(name: string): string {
  const start = script.indexOf(`function ${name}`);
  expect(start).toBeGreaterThan(-1);
  return script.slice(start, script.indexOf("\n}\n", start) + 3);
}

/**
 * Runs Restore-DatabaseAccess against stand-ins: `opens` says, for each attempt to open the
 * database, whether it works; `exists` whether the database is there at all. Prints the
 * restarts, the log and the outcome.
 */
function run(opts: { exists: boolean; opens: boolean[]; wait?: number }): string[] {
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    "class ProvisionError : System.Exception { [int] $Code; ProvisionError([int] $c, [string] $m) : base($m) { $this.Code = $c } }",
    "$Port = 14330; $Database = 'ProjectManager'; $ServiceName = 'MSSQL$PROJECTMGR'",
    `$script:exists = $${opts.exists}`,
    `$script:opens = [System.Collections.Generic.Queue[bool]]::new([bool[]]@(${opts.opens.map((o) => `$${o}`).join(",") || ""}))`,
    "$script:out = New-Object System.Collections.Generic.List[string]",
    'function Write-Log([string] $m) { $script:out.Add("log: $m") }',
    "function Start-Sleep { }",
    'function Start-SqlService([bool] $Restart) { $script:out.Add("restart: $Restart") }',
    "function Invoke-Sql([string] $cs, [string] $sql) {",
    "  if ($cs -match 'Database=master') { if ($script:exists) { return 5 } else { return [DBNull]::Value } }",
    "  if ($script:opens.Count -gt 0 -and $script:opens.Dequeue()) { return 1 }",
    "  throw \"Database 'ProjectManager' cannot be opened due to inaccessible files or insufficient memory or disk space.\"",
    "}",
    fn("Get-DatabaseProblem"),
    fn("Restore-DatabaseAccess"),
    `try { Restore-DatabaseAccess ${opts.wait ?? 120}; $script:out.Add('done') } catch { $script:out.Add("error $($_.Exception.Code): $($_.Exception.Message)") }`,
    "$script:out",
  ].join("\n");
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    encoding: "utf8",
    timeout: 60_000,
  })
    .trim()
    .split(/\r?\n/);
}

describe("provision.ps1 restarts an engine that cannot open the database", () => {
  it("checks the database in the connection repair and in the full repair", () => {
    const serviceOnly = script.slice(
      script.indexOf("  if ($ServiceOnly) {\n    if (-not (Get-Service"),
    );
    expect(serviceOnly.indexOf("Restore-DatabaseAccess")).toBeLessThan(
      serviceOnly.indexOf("=== Service connection repair complete ==="),
    );
    // Before the logins: a password rotation must not start on an engine that cannot finish it.
    expect(
      script.indexOf("  Start-SqlService $net.Changed\n  Restore-DatabaseAccess"),
    ).toBeLessThan(script.indexOf("Invoke-Sql $adminCs $loginSql"));
  });

  const windows = os.platform() === "win32";

  it.skipIf(!windows)(
    "leaves a database that opens alone",
    () => {
      expect(run({ exists: true, opens: [true] })).toEqual(["done"]);
    },
    60_000,
  );

  it.skipIf(!windows)(
    "leaves a PC that has no database yet alone",
    () => {
      expect(run({ exists: false, opens: [] })).toEqual(["done"]);
    },
    60_000,
  );

  it.skipIf(!windows)(
    "restarts the engine once and waits for the database to open",
    () => {
      const out = run({ exists: true, opens: [false, false, true] });
      expect(out[0]).toMatch(
        /^log: SQL Server cannot open the ProjectManager database: .*insufficient memory/,
      );
      expect(out.filter((l) => l.startsWith("restart:"))).toEqual(["restart: True"]);
      expect(out.slice(-2)).toEqual([
        "log: The ProjectManager database opens again after the restart.",
        "done",
      ]);
    },
    60_000,
  );

  it.skipIf(!windows)(
    "fails with code 40 when a restart does not help",
    () => {
      const out = run({ exists: true, opens: [false, false], wait: 0 });
      expect(out.filter((l) => l.startsWith("restart:"))).toEqual(["restart: True"]);
      expect(out.at(-1)).toMatch(
        /^error 40: SQL Server still cannot open the ProjectManager database after a restart: /,
      );
    },
    60_000,
  );
});
