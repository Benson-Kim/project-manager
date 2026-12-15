import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";

const root = path.join(__dirname, "..", "..");
const script = fs
  .readFileSync(path.join(root, "electron/setup/provision.ps1"), "utf8")
  .replaceAll("\r\n", "\n");
const media = path.join(root, "installers", "sql-express", "SQLEXPR_x64_ENU.exe");

/** Assert-MicrosoftAuthenticode as provision.ps1 has it, ready to run on its own. */
function signatureCheck(): string {
  const start = script.indexOf("function Assert-MicrosoftAuthenticode");
  const end = script.indexOf("\n}\n", start) + 3;
  return script.slice(start, end);
}

describe("provision.ps1 SQL Server signature check", () => {
  it("lets a timestamp, and only a timestamp, excuse an expired signing certificate", () => {
    const check = signatureCheck();
    expect(check).toContain("if ($null -ne $sig.TimeStamperCertificate) {");
    expect(check).toContain("X509VerificationFlags]::IgnoreNotTimeValid");
    // The other checks stay: a valid signature, Microsoft as signer and root, the Code Signing EKU.
    expect(check).toContain("$sig.Status -ne 'Valid'");
    expect(check).toContain("Microsoft Root Certificate Authority");
    expect(check).toContain("1.3.6.1.5.5.7.3.3");
  });

  it("keeps exit 20 for missing setup files and 22 for files that fail a check", () => {
    const twenty = [...script.matchAll(/ProvisionError\]::new\(20, "([^"]*)/g)].map((m) => m[1]);
    expect(twenty).toEqual([
      expect.stringContaining("This PC has no Modulus database engine yet."),
    ]);
    expect(signatureCheck()).not.toContain("::new(20,");
    expect(script).toContain('::new(22, "SQL Server installer SHA-256 mismatch');
    expect(script).toContain("::new(22, 'Expected publisher.cer is missing.')");
  });

  // The pinned media is signed by a Microsoft certificate that expired in 2023, under an
  // intermediate that expired in July 2026: the case that stopped every new install.
  it.skipIf(os.platform() !== "win32" || !fs.existsSync(media))(
    "accepts the pinned SQL Server media on Windows",
    () => {
      const ps = [
        "$ErrorActionPreference = 'Stop'",
        "class ProvisionError : System.Exception { [int] $Code; ProvisionError([int] $c, [string] $m) : base($m) { $this.Code = $c } }",
        "function Assert-NoReparsePoint([string] $p) { }",
        signatureCheck(),
        `Assert-MicrosoftAuthenticode '${media.replaceAll("'", "''")}'`,
        "'accepted'",
      ].join("\n");
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", ps],
        {
          encoding: "utf8",
          timeout: 60_000,
        },
      );
      expect(out.trim()).toBe("accepted");
    },
    60_000,
  );
});
