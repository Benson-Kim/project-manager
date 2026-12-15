import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8").replaceAll("\r\n", "\n");

const nsh = read("build-resources", "installer.nsh");
const builder = read("electron-builder.config.cjs");

describe("NSIS installer security contracts", () => {
  it("disables user elevation and elevate.exe helper in electron-builder.config.cjs", () => {
    expect(builder).toMatch(/allowElevation:\s*false/);
    expect(builder).toMatch(/packElevateHelper:\s*false/);
    expect(builder).toContain('include: r("build-resources", "installer.nsh")');
  });

  it("includes build-time pinned setup hashes and forces per-user mode in customInit", () => {
    expect(nsh).toContain('!include "${BUILD_RESOURCES_DIR}\\..\\build\\nsis-setup-hashes.nsh"');
    const customInit = nsh.match(/!macro customInit([\s\S]*?)!macroend/)?.[1] ?? "";
    expect(customInit).toContain('!ifndef BUILD_UNINSTALLER');
    expect(customInit).toContain('StrCpy $hasPerMachineInstallation "0"');
    expect(customInit).toContain("!insertmacro setInstallModePerUser");
    expect(customInit).toMatch(/Rename "\$INSTDIR\.previous" "\$INSTDIR"\s+IfErrors pm_restore_done/);
  });

  it("resolves ProgramData via SetShellVarContext all and checks the SQL service registry key", () => {
    expect(nsh).not.toContain("ReadEnvStr $R2 PROGRAMDATA");
    expect(nsh).toContain("SetShellVarContext all\n  StrCpy $R2 $APPDATA\n  SetShellVarContext current");
    expect(nsh).toContain('ReadRegStr $R4 HKLM "SYSTEM\\CurrentControlSet\\Services\\MSSQL$$PROJECTMGR" "ImagePath"');
  });

  it("never runs setup scripts directly from $INSTDIR and verifies hashes in an Admin-only GUID folder", () => {
    expect(nsh).not.toMatch(/-File\s+"?\$INSTDIR\\resources\\setup\\/);
    expect(nsh).toContain("${PM_PROVISION_SHA256}");
    expect(nsh).toContain("${PM_REMOVE_OLD_SHA256}");
    expect(nsh).toContain("${PM_SQL_MEDIA_SHA256}");
    expect(nsh).toContain("${PM_PUBLISHER_CER_SHA256}");
    expect(nsh).toContain("S-1-5-32-544");
    expect(nsh).toContain("S-1-5-18");
    expect(nsh).toContain("-EncodedCommand");
    expect(nsh).toContain("-Verb RunAs");
    expect(nsh).toContain("'-RequireElevated'");
    expect(nsh).toContain("exit 11");
    expect(nsh).toContain("= 21");
  });

  it("gates legacy removal on fresh installs and never runs user-writable uninstaller when elevated", () => {
    const customInstall = nsh.match(/!macro customInstall\n([\s\S]*?)!macroend/)?.[1] ?? "";
    expect(customInstall).toContain("${ifNot} ${isUpdated}");
    expect(customInstall).toContain("${ifNot} ${UAC_IsAdmin}");
    expect(customInstall).toContain('CopyFiles /SILENT "$R3\\Uninstall Project Manager.exe" "$PLUGINSDIR\\legacy-uninstaller.exe"');
    expect(customInstall).not.toMatch(/ExecWait\s+'"\$R3\\Uninstall Project Manager\.exe"/);
  });
});

describe("NSIS installer first-run experience", () => {
  it("approves the user running the installer, so the first launch needs no second admin prompt", () => {
    // Taken before elevation, from the installer's own token. Only an ordinary local or domain
    // account reaches the elevated script: the built-in Administrator (RID 500) and other RIDs
    // below 1000 are refused by provision.ps1's Assert-ApprovableSid, which would stop the setup.
    expect(nsh).toContain(
      "$$u=[string][Security.Principal.WindowsIdentity]::GetCurrent().User.Value; if ($$u -notmatch '^S-1-5-21(-\\d+){4}$$' -or [uint64]($$u -split '-')[-1] -lt 1000) { $$u='' };",
    );
    expect(nsh).toContain("('$$user = '''+$$u+'''')");
    expect(nsh).toContain("if ($$user) { $$args += @(''-ApproveUserSid'', $$user) }");
  });

  it("keeps the PC from sleeping on its own while the database is set up and updated", () => {
    const awake = nsh.indexOf("SetThreadExecutionState(i 0x80000001)");
    const engine = nsh.indexOf("; 3. Database engine");
    const schema = nsh.indexOf("--apply-database");
    const released = nsh.indexOf("SetThreadExecutionState(i 0x80000000)");
    expect(awake).toBeGreaterThan(-1);
    expect(awake).toBeLessThan(engine);
    expect(schema).toBeLessThan(released);
  });
});
