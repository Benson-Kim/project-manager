import { execFileSync, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROVISION_FILE,
  PUBLISHER_FILE,
  REMOVE_ALL_USERS_FILE,
  SETUP_FILE_UNVERIFIED,
  SQL_MEDIA_FILE,
  buildElevatedBootstrap,
  decodeCommand,
  encodeCommand,
  formatNsisSetupHashes,
  hashFile,
  isAppDataRoot,
} from "../elevated-setup";
import { machineConfigPath } from "../machine-config";
import { runElevatedRepair, runElevatedServiceRepair } from "../sql-service";

const run = vi.hoisted(() => ({
  hashes: null as Record<string, string> | null,
  exec: vi.fn(),
  exitCode: 0,
}));

vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  return { ...actual, execFile: run.exec };
});
vi.mock("../setup-hashes", () => ({
  get SETUP_HASHES() {
    return run.hashes;
  },
}));

const log = { file: "", info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const HASH = (c: string) => c.repeat(64);

function elevatedCommand(call = 0): string {
  const outer = String(run.exec.mock.calls[call][1].at(-1));
  const encoded = outer.match(/-EncodedCommand ([A-Za-z0-9+/=]+)'/)?.[1] ?? "";
  return decodeCommand(encoded);
}

beforeEach(() => {
  vi.clearAllMocks();
  run.hashes = { "provision.ps1": HASH("a") };
  run.exitCode = 0;
  run.exec.mockImplementation(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      callback: (err: Error | null, out?: { stdout: string; stderr: string }) => void,
    ) => {
      if (run.exitCode === 0) callback(null, { stdout: "", stderr: "" });
      else callback(Object.assign(new Error("failed"), { code: run.exitCode }));
    },
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("doubles every character PowerShell takes as a single quote", () => {
  const text = buildElevatedBootstrap({
    powershell: "p",
    script: { name: "provision.ps1", source: "C:\\O\u2019Brien\\p.ps1", sha256: HASH("a") },
    args: ["a\u2018b\u201ac\u201bd'e"],
  });
  expect(text).toContain("'C:\\O\u2019\u2019Brien\\p.ps1'");
  expect(text).toContain("'a\u2018\u2018b\u201a\u201ac\u201b\u201bd''e'");
});

describe("the elevated run starts from a folder only administrators can write", () => {
  const input = {
    powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    script: {
      name: "provision.ps1",
      source: "C:\\Users\\x\\Programs\\setup\\provision.ps1",
      sha256: HASH("a"),
    },
    args: ["-Beta"],
  };

  it("exposes the remove-all-users script constant and locks PSModulePath and PATH", () => {
    expect(REMOVE_ALL_USERS_FILE).toBe("remove-all-users-install.ps1");
    const text = buildElevatedBootstrap(input);
    expect(text).toContain("$SysDir = [Environment]::GetFolderPath('System')");
    expect(text).toContain("$WinDir = [Environment]::GetFolderPath('Windows')");
    expect(text).toContain(
      "$env:PSModulePath = Join-Path $SysDir 'WindowsPowerShell\\v1.0\\Modules'",
    );
    expect(text).toContain('$env:PATH = "$SysDir;$WinDir"');
    expect(text).not.toContain("$env:SystemRoot");
  });

  it("runs the checked copy, never the file in the install folder", () => {
    const text = buildElevatedBootstrap(input);
    expect(text).toContain("'-File', (Join-Path $work 'provision.ps1'), '-RequireElevated'");
    expect(text).not.toMatch(/-File'?,?\s*'C:\\Users/);
    expect(text.indexOf("Copy-Verified 'C:\\Users")).toBeLessThan(text.indexOf("& $psExe"));
  });

  it("makes the staging folder owned by Administrators and accessible by SYSTEM and Administrators only", () => {
    const text = buildElevatedBootstrap(input);
    expect(text).toContain("SetAccessRuleProtection($true, $false)");
    expect(text).toContain(
      "SetOwner((New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')))",
    );
    expect(text).toContain("'S-1-5-18', 'S-1-5-32-544'");
    for (const broader of ["S-1-5-32-545", "S-1-1-0", "S-1-5-11", "S-1-5-4"]) {
      expect(text).not.toContain(broader);
    }
    expect(text).toContain("CreateDirectory($work, $acl)");
    expect(text).toContain("(Join-Path $WinDir 'Temp')");
  });

  it("uses bounded streaming SHA-256 copy with reparse-point rejection and CreateNew", () => {
    const text = buildElevatedBootstrap(input);
    expect(text).not.toContain("Copy-Item");
    expect(text).toContain("ReparsePoint");
    expect(text).toContain("[IO.FileMode]::CreateNew");
    expect(text).toContain("[Security.Cryptography.SHA256]::Create()");
    expect(text).toContain(`$code = ${SETUP_FILE_UNVERIFIED}`);
    expect(text).toContain(`'${HASH("a")}'`);
    expect(text).toMatch(/\) -ne 'ok'\) \{\s+\$code = 21/);
  });

  it("removes the staging folder even when the run fails", () => {
    const text = buildElevatedBootstrap(input);
    expect(text).toMatch(/finally \{[\s\S]*Remove-Item -LiteralPath \$work -Recurse -Force/);
    expect(text.trimEnd().endsWith("exit $code")).toBe(true);
  });

  it("refuses unsafe file names and invalid checksums", () => {
    for (const badName of ["../evil.ps1", "a/b.ps1", ".", "..", "bad name.ps1", ""]) {
      expect(() =>
        buildElevatedBootstrap({ ...input, script: { ...input.script, name: badName } }),
      ).toThrow("Invalid setup file name");
    }
    for (const bad of ["", "abc", `${HASH("a").slice(1)}'; calc; '`, HASH("z")]) {
      expect(() =>
        buildElevatedBootstrap({ ...input, script: { ...input.script, sha256: bad } }),
      ).toThrow("No valid checksum");
    }
  });

  it("stages certificate and SQL media, aborts on mismatch for either, and passes pinned SHA-256 args", () => {
    const text = buildElevatedBootstrap({
      ...input,
      certificate: { name: "publisher.cer", source: "C:\\s\\publisher.cer", sha256: HASH("b") },
      installer: { name: "SQLEXPR_x64_ENU.exe", source: "C:\\s\\sql.exe", sha256: HASH("c") },
    });
    expect(text).toContain(
      `Copy-Verified 'C:\\s\\publisher.cer' 'publisher.cer' '${HASH("b")}' 65536`,
    );
    expect(text).toContain(
      `Copy-Verified 'C:\\s\\sql.exe' 'SQLEXPR_x64_ENU.exe' '${HASH("c")}' 629145600`,
    );
    expect(text).toMatch(/\$certStatus -eq 'mismatch'\) \{\s+\$code = 21/);
    expect(text).toMatch(/\$insStatus -eq 'mismatch'\) \{\s+\$code = 21/);
    expect(text).toContain(`'-ExpectedCertSha256', '${HASH("b")}'`);
    expect(text).toContain(
      `'-SqlInstaller', (Join-Path $work 'SQLEXPR_x64_ENU.exe'), '-ExpectedSqlSha256', '${HASH("c")}'`,
    );
  });

  it("quotes every value it embeds", () => {
    const text = buildElevatedBootstrap({
      ...input,
      script: { ...input.script, source: "C:\\O'Neil\\provision.ps1" },
      args: ["-DataRoot", "C:\\a'b"],
    });
    expect(text).toContain("'C:\\O''Neil\\provision.ps1'");
    expect(text).toContain("'-DataRoot', 'C:\\a''b'");
  });

  it("hands the elevated process one encoded command line it cannot be changed after approval", () => {
    const text = buildElevatedBootstrap(input);
    expect(decodeCommand(encodeCommand(text))).toBe(text);
  });
});

describe("formatNsisSetupHashes", () => {
  it("emits valid NSIS !define entries and omits publisher.cer when absent", () => {
    const text = formatNsisSetupHashes({
      [PROVISION_FILE]: HASH("A"),
      [REMOVE_ALL_USERS_FILE]: HASH("b"),
      [SQL_MEDIA_FILE]: HASH("c"),
    });
    expect(text).toContain(`!define PM_PROVISION_SHA256 "${HASH("a")}"`);
    expect(text).toContain(`!define PM_REMOVE_OLD_SHA256 "${HASH("b")}"`);
    expect(text).toContain(`!define PM_SQL_MEDIA_SHA256 "${HASH("c")}"`);
    expect(text).not.toContain("PM_PUBLISHER_CER_SHA256");

    const withCert = formatNsisSetupHashes({
      [PROVISION_FILE]: HASH("a"),
      [REMOVE_ALL_USERS_FILE]: HASH("b"),
      [SQL_MEDIA_FILE]: HASH("c"),
      [PUBLISHER_FILE]: HASH("d"),
    });
    expect(withCert).toContain(`!define PM_PUBLISHER_CER_SHA256 "${HASH("d")}"`);
  });

  it("throws when a required hash is missing or invalid", () => {
    expect(() => formatNsisSetupHashes({ [PROVISION_FILE]: HASH("a") })).toThrow(
      /Missing or invalid SHA-256/,
    );
  });
});

describe("what a packaged build runs elevated", () => {
  it("embeds the checksum this build shipped with and runs from the staged copy", async () => {
    await runElevatedRepair(
      "C:\\Modulus\\setup\\provision.ps1",
      "C:\\none\\sql.exe",
      log,
      false,
      true,
    );
    const command = elevatedCommand();
    expect(command).toContain(`'${HASH("a")}'`);
    expect(command).toContain("'-File', (Join-Path $work 'provision.ps1'), '-RequireElevated'");
  });

  it("fails closed when SETUP_HASHES is null in a packaged build", async () => {
    run.hashes = null;
    await expect(
      runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true),
    ).rejects.toThrow("setup checksums for this packaged build are missing");
    await expect(
      runElevatedServiceRepair(
        "C:\\p\\provision.ps1",
        "C:\\none\\sql.exe",
        { instanceName: "PROJECTMGR", port: 14330, dataRoot: "C:\\ProgramData\\Modulus" },
        log,
        false,
        true,
      ),
    ).rejects.toThrow("setup checksums for this packaged build are missing");
    expect(run.exec).not.toHaveBeenCalled();
  });

  it("refuses to run a setup file this build has no checksum for, before asking for administrator approval", async () => {
    run.hashes = {};
    await expect(
      runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true),
    ).rejects.toThrow("cannot be checked");
    expect(run.exec).not.toHaveBeenCalled();
  });

  it("leaves out a publisher certificate this build has no checksum for", async () => {
    await runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true);
    expect(elevatedCommand()).not.toContain("publisher.cer");
    run.hashes = { "provision.ps1": HASH("a"), "publisher.cer": HASH("b") };
    await runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true);
    expect(elevatedCommand(1)).toContain("publisher.cer");
  });

  it("does not hand over SQL Server media it has no checksum for", async () => {
    await runElevatedRepair("C:\\p\\provision.ps1", process.execPath, log, false, true);
    expect(elevatedCommand()).not.toContain("-SqlInstaller");
    run.hashes = { "provision.ps1": HASH("a"), "SQLEXPR_x64_ENU.exe": HASH("c") };
    await runElevatedRepair("C:\\p\\provision.ps1", process.execPath, log, false, true);
    expect(elevatedCommand(1)).toContain("-SqlInstaller");
  });

  it("hands a Windows user to approve to the elevated setup as one quoted argument", async () => {
    const sid = "S-1-5-21-1111111111-2222222222-3333333333-1002";
    await runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, true, true, sid);
    const command = elevatedCommand();
    expect(command).toContain(`$arguments += @('-Beta', '-ApproveUserSid', '${sid}')`);
    expect(command.indexOf("'-RequireElevated'")).toBeLessThan(
      command.indexOf("'-ApproveUserSid'"),
    );
  });

  it("never lets an account that is not a single local user reach the elevated command", async () => {
    for (const sid of [
      "S-1-1-0",
      "S-1-5-32-545",
      "S-1-5-21-1-2-3",
      "S-1-5-21-1-2-3-501",
      "S-1-5-21-1-2-3-1002'; Start-Process calc; '",
    ]) {
      await expect(
        runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true, sid),
      ).rejects.toThrow("not a valid account");
    }
    expect(run.exec).not.toHaveBeenCalled();
  });

  it("leaves the approval argument out when no user is named", async () => {
    await runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true);
    expect(elevatedCommand()).not.toContain("-ApproveUserSid");
  });

  it("explains a setup file that did not match and logs it", async () => {
    run.exitCode = SETUP_FILE_UNVERIFIED;
    await expect(
      runElevatedRepair("C:\\p\\provision.ps1", "C:\\none\\sql.exe", log, false, true),
    ).rejects.toThrow("not the ones that came with this version");
    expect(log.error).toHaveBeenCalled();
  });
});

describe("a development run has no shipped checksums", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-setup-"));
    run.hashes = null;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("pins the repo's own file as it is when the repair starts", async () => {
    const script = path.join(dir, "provision.ps1");
    fs.writeFileSync(script, "exit 0\n");
    await runElevatedRepair(script, path.join(dir, "none.exe"), log, false, false);
    expect(elevatedCommand()).toContain(`'${await hashFile(script)}'`);
  });

  it("refuses a script that is not there", async () => {
    await expect(
      runElevatedRepair(
        path.join(dir, "provision.ps1"),
        path.join(dir, "none.exe"),
        log,
        false,
        false,
      ),
    ).rejects.toThrow("cannot be checked");
    expect(run.exec).not.toHaveBeenCalled();
  });
});

describe("the data folder handed to the elevated repair", () => {
  const target = { instanceName: "PROJECTMGR", port: 14330 };

  beforeEach(() => {
    vi.stubEnv("ProgramData", "C:\\ProgramData");
  });

  it.each([
    "C:\\ProgramData\\Modulus",
    "c:\\programdata\\modulus\\",
    "C:\\ProgramData\\Project Manager",
  ])("passes the app's own folder %s for client builds", async (dataRoot) => {
    await runElevatedServiceRepair(
      "C:\\p\\provision.ps1",
      "x",
      { ...target, dataRoot },
      log,
      false,
      false,
    );
    expect(elevatedCommand()).toContain(`'-DataRoot', '${dataRoot}'`);
  });

  it("isolates client and beta folders per channel", () => {
    expect(isAppDataRoot("C:\\ProgramData\\Modulus Beta", "C:\\ProgramData", false)).toBe(false);
    expect(isAppDataRoot("C:\\ProgramData\\Modulus Beta", "C:\\ProgramData", true)).toBe(true);
    expect(isAppDataRoot("C:\\ProgramData\\Modulus", "C:\\ProgramData", true)).toBe(false);
    expect(isAppDataRoot("C:\\ProgramData\\Project Manager", "C:\\ProgramData", true)).toBe(false);
  });

  it.each([
    "C:\\Users\\someone\\Desktop\\mine",
    "C:\\ProgramData\\Modulus\\..\\..\\Users\\someone",
    "C:\\ProgramData\\Modulus.old",
    "D:\\ProgramData\\Modulus",
    "\\\\server\\share\\Modulus",
    "C:\\ProgramData\\Modulus\\logs",
    "C:\\ProgramData\\Modulus Beta",
  ])("leaves out %s and lets the script use its own default", async (dataRoot) => {
    await runElevatedServiceRepair(
      "C:\\p\\provision.ps1",
      "x",
      { ...target, dataRoot },
      log,
      false,
      false,
    );
    expect(elevatedCommand()).not.toContain("-DataRoot");
    expect(elevatedCommand()).toContain("'-ServiceOnly'");
    expect(log.warn).toHaveBeenCalled();
  });

  it("compares against the real ProgramData of this PC", () => {
    expect(isAppDataRoot("E:\\PD\\Modulus", "E:\\PD")).toBe(true);
    expect(isAppDataRoot("C:\\ProgramData\\Modulus", "E:\\PD")).toBe(false);
  });
});

describe("PM_MACHINE_CONFIG", () => {
  const env = { PM_MACHINE_CONFIG: "C:\\Users\\someone\\machine.json" };

  it("is ignored by an installed app", () => {
    expect(machineConfigPath(true, env)).not.toContain("someone");
    expect(machineConfigPath(true, env)).toMatch(/machine\.json$/);
  });

  it("still points a development run at another SQL Server", () => {
    expect(machineConfigPath(false, env)).toBe(env.PM_MACHINE_CONFIG);
    expect(machineConfigPath(false, {})).toMatch(/machine\.json$/);
  });
});

const powershell = path.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);

describe.runIf(process.platform === "win32")("the generated step on Windows PowerShell", () => {
  let dir: string;
  let staging: string;
  let sid: string;

  const fake = `
param(
  [string] $SqlInstaller = '',
  [string] $ExpectedCertSha256 = '',
  [string] $ExpectedSqlSha256 = '',
  [switch] $RequireElevated,
  [switch] $Beta,
  [switch] $ServiceOnly,
  [string] $InstanceName = ''
)
$acl = Get-Acl -LiteralPath $PSScriptRoot
$report = [ordered]@{
  root = $PSScriptRoot
  sqlInstaller = $SqlInstaller
  expectedCertSha256 = $ExpectedCertSha256
  expectedSqlSha256 = $ExpectedSqlSha256
  requireElevated = [bool] $RequireElevated
  beta = [bool] $Beta
  serviceOnly = [bool] $ServiceOnly
  instance = $InstanceName
  protected = $acl.AreAccessRulesProtected
  identities = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value })
  files = @(Get-ChildItem -LiteralPath $PSScriptRoot | ForEach-Object { $_.Name })
}
$report | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $env:PM_TEST_OUT 'report.json')
exit 7
`;

  beforeEach(() => {
    // The bootstrap reports the folder it really used, so the paths compared against it
    // must be canonical too: a Windows temp folder often arrives as an 8.3 short name
    // (C:\Users\RUNNER~1\...) that no longer matches once it is resolved.
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pm-elevated-")));
    staging = path.join(dir, "staging");
    fs.mkdirSync(staging);
    fs.writeFileSync(path.join(dir, "provision.ps1"), fake);
    fs.writeFileSync(path.join(dir, "publisher.cer"), "certificate");
    fs.writeFileSync(path.join(dir, "sql.exe"), "installer");
    sid = execFileSync(
      path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      { encoding: "utf8" },
    )
      .trim()
      .split(",")[1]
      .replace(/"/g, "");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  async function stage(
    change: (files: Record<string, string>) => void = () => {},
    opts: { maxSqlBytes?: number } = {},
  ) {
    const files = {
      "provision.ps1": path.join(dir, "provision.ps1"),
      "publisher.cer": path.join(dir, "publisher.cer"),
      "SQLEXPR_x64_ENU.exe": path.join(dir, "sql.exe"),
    };
    const hashes = Object.fromEntries(
      await Promise.all(Object.entries(files).map(async ([n, f]) => [n, await hashFile(f)])),
    );
    change(files);
    const text = buildElevatedBootstrap({
      powershell,
      script: {
        name: "provision.ps1",
        source: files["provision.ps1"],
        sha256: hashes["provision.ps1"],
      },
      certificate: {
        name: "publisher.cer",
        source: files["publisher.cer"],
        sha256: hashes["publisher.cer"],
      },
      installer: {
        name: "SQLEXPR_x64_ENU.exe",
        source: files["SQLEXPR_x64_ENU.exe"],
        sha256: hashes["SQLEXPR_x64_ENU.exe"],
        maxBytes: opts.maxSqlBytes,
      },
      args: ["-ServiceOnly", "-InstanceName", "PROJECTMGR"],
      stagingRoot: staging,
      allowedSids: ["S-1-5-18", "S-1-5-32-544", sid],
    });
    const result = spawnSync(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        encodeCommand(text),
      ],
      { windowsHide: true, timeout: 60_000, env: { ...process.env, PM_TEST_OUT: dir } },
    );
    const code = result.status;
    const reportFile = path.join(dir, "report.json");
    const report = fs.existsSync(reportFile)
      ? (JSON.parse(fs.readFileSync(reportFile, "utf8").replace(/^\uFEFF/, "")) as Record<
          string,
          unknown
        >)
      : null;
    return { code, report, hashes };
  }

  it("runs the copy from a protected folder that holds only the checked files, passes the exit code on, and cleans up", async () => {
    const { code, report, hashes } = await stage();
    expect(code).toBe(7);
    expect(report).not.toBeNull();
    const root = String(report?.root);
    expect(path.dirname(root)).toBe(staging);
    expect(root).not.toBe(dir);
    expect(report?.protected).toBe(true);
    expect(report?.identities).toEqual(expect.arrayContaining(["S-1-5-18", "S-1-5-32-544"]));
    expect(report?.identities).not.toContain("S-1-5-32-545");
    expect(report?.identities).not.toContain("S-1-1-0");
    expect(String(report?.sqlInstaller)).toBe(path.join(root, "SQLEXPR_x64_ENU.exe"));
    expect(report?.requireElevated).toBe(true);
    expect(report?.expectedCertSha256).toBe(hashes["publisher.cer"]);
    expect(report?.expectedSqlSha256).toBe(hashes["SQLEXPR_x64_ENU.exe"]);
    expect(report?.serviceOnly).toBe(true);
    expect(report?.instance).toBe("PROJECTMGR");
    expect(fs.readdirSync(staging)).toEqual([]);
  }, 60_000);

  it("does not run a script that changed after the checksum was taken", async () => {
    const { code, report } = await stage((files) =>
      fs.appendFileSync(files["provision.ps1"], "\n# changed\n"),
    );
    expect(code).toBe(SETUP_FILE_UNVERIFIED);
    expect(report).toBeNull();
    expect(fs.readdirSync(staging)).toEqual([]);
  }, 60_000);

  it("does not run when the certificate changed", async () => {
    const { code, report } = await stage((files) =>
      fs.writeFileSync(files["publisher.cer"], "other"),
    );
    expect(code).toBe(SETUP_FILE_UNVERIFIED);
    expect(report).toBeNull();
  }, 60_000);

  it("refuses to run with exit code 21 when the SQL Server media changed", async () => {
    const { code, report } = await stage((files) =>
      fs.writeFileSync(files["SQLEXPR_x64_ENU.exe"], "other"),
    );
    expect(code).toBe(SETUP_FILE_UNVERIFIED);
    expect(report).toBeNull();
    expect(fs.readdirSync(staging)).toEqual([]);
  }, 60_000);

  it("refuses with exit code 21 when a staged file exceeds maxBytes", async () => {
    const { code, report } = await stage(() => {}, { maxSqlBytes: 4 });
    expect(code).toBe(SETUP_FILE_UNVERIFIED);
    expect(report).toBeNull();
    expect(fs.readdirSync(staging)).toEqual([]);
  }, 60_000);

  it("runs without -SqlInstaller when the SQL Server media is absent", async () => {
    const { code, report } = await stage((files) => fs.unlinkSync(files["SQLEXPR_x64_ENU.exe"]));
    expect(code).toBe(7);
    expect(report?.sqlInstaller).toBe("");
    expect(report?.expectedSqlSha256).toBe("");
    expect(report?.files).not.toContain("SQLEXPR_x64_ENU.exe");
  }, 60_000);
});

describe("the approval-only run", () => {
  it("proves elevation and ends before anything on the PC is changed", () => {
    const script = fs
      .readFileSync(path.join(process.cwd(), "electron", "setup", "provision.ps1"), "utf8")
      .replace(/\r\n/g, "\n");
    const main = script.slice(script.indexOf("$exitCode = 0\ntry {"));
    const elevated = main.indexOf("'Provisioning must run as administrator.'");
    const start = main.indexOf("  if ($ApprovalOnly) {");
    const end = main.indexOf("exit 0", start);
    expect(elevated).toBeGreaterThan(0);
    expect(start).toBeGreaterThan(elevated);
    expect(end).toBeLessThan(main.indexOf("=== Provisioning start"));
    const calls = main.slice(start, end).match(/\b[A-Z][a-z]+-[A-Z][A-Za-z]+/g) ?? [];
    expect([...new Set(calls)].sort()).toEqual([
      "Enable-FileLogging",
      "Test-Path",
      "Test-TrustedAdminOwner",
      "Write-Log",
    ]);
  });
});
