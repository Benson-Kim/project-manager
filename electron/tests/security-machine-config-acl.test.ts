import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const script = fs
  .readFileSync(path.join(__dirname, "..", "setup", "provision.ps1"), "utf8")
  .replaceAll("\r\n", "\n");

const body = (from: string, to: string) => {
  const start = script.indexOf(from);
  const end = script.indexOf(to, start);
  expect(start, `"${from}" is in provision.ps1`).toBeGreaterThanOrEqual(0);
  expect(end, `"${to}" follows "${from}"`).toBeGreaterThan(start);
  return script.slice(start, end);
};

describe("who can read machine.json", () => {
  it("never grants the Users group read access to the file", () => {
    const writing = body("$config = [ordered]@{", "Wrote $ConfigPath");
    const security = body("function New-ConfigFileSecurity", "function Test-ConfigOpenToEveryone");
    for (const text of [writing, security]) {
      expect(text).not.toContain("S-1-5-32-545");
      expect(text).not.toContain("S-1-1-0");
      expect(text).not.toContain("S-1-5-11");
      expect(text).not.toMatch(/BUILTIN\\Users|'Users'|Everyone|Authenticated Users/);
    }
  });

  it("keeps the secret out of the file until the restricted ACL is on the open handle", () => {
    const writing = body("$config = [ordered]@{", "Wrote $ConfigPath");
    const created = writing.indexOf("[IO.FileMode]::CreateNew");
    const restricted = writing.indexOf("$fs.SetAccessControl(");
    const written = writing.indexOf("$fs.Write(");
    const moved = writing.indexOf("Move-Item");
    expect(created).toBeGreaterThanOrEqual(0);
    expect(created).toBeLessThan(restricted);
    expect(restricted).toBeLessThan(written);
    expect(written).toBeLessThan(moved);
    expect(writing).toContain("[IO.FileShare]::None");
    expect(writing).toContain(
      "[Security.AccessControl.FileSystemRights]'Write, ReadPermissions, ChangePermissions, TakeOwnership'",
    );
    expect(writing.indexOf("Assert-NoReparsePoint")).toBeLessThan(moved);
  });

  it("gives read access to the group and the approved user and full control only to SYSTEM and Administrators", () => {
    const security = body("function New-ConfigFileSecurity", "function Test-ConfigOpenToEveryone");
    expect(security).toContain("SetAccessRuleProtection($true, $false)");
    expect(security).toContain("@('S-1-5-18', 'S-1-5-32-544')");
    expect(security).toContain("'FullControl', 'Allow'");
    expect(security).toContain("$readers = @($GroupSid)");
    expect(security).toContain("if ($ApproveUserSid) { $readers += ");
    expect(security).toContain("'ReadAndExecute', 'Allow'");
    expect(security).not.toContain("'Modify'");
    expect(security).not.toContain("'Write'");
  });

  it("records the group name so the app can tell the user which group to join", () => {
    const writing = body("$config = [ordered]@{", "Wrote $ConfigPath");
    expect(writing).toContain("accessGroup      = $AccessGroup");
    expect(script).toContain(
      "$AccessGroup = if ($Beta) { 'Modulus Beta Users' } else { 'Modulus Users' }",
    );
  });
});

describe("approving a Windows user", () => {
  it("accepts only one individual local or domain account on the command line", () => {
    expect(script).toContain(
      "[ValidatePattern('^$|^S-1-5-21(-\\d+){4}$')] [string] $ApproveUserSid = ''",
    );
  });

  it("refuses the broad accounts and every account below RID 1000", () => {
    const check = body("function Assert-ApprovableSid", "function Initialize-AccessGroup");
    const list = body("$script:BroadSids = @(", "\n");
    for (const sid of [
      "S-1-1-0",
      "S-1-5-32-545",
      "S-1-5-32-546",
      "S-1-5-11",
      "S-1-5-4",
      "S-1-2-0",
    ]) {
      expect(list).toContain(`'${sid}'`);
    }
    expect(check).toContain("^S-1-5-21(-\\d+){4}$");
    expect(check).toContain("$rid -ge 1000");
    expect(check).toContain("$Sid -in $script:BroadSids");
    expect(check).toContain("[ProvisionError]::new(50");
  });

  it("checks the account before the group is created or changed", () => {
    const group = body("function Initialize-AccessGroup", "function New-ConfigFileSecurity");
    expect(group.indexOf("Assert-ApprovableSid")).toBeGreaterThanOrEqual(0);
    expect(group.indexOf("Assert-ApprovableSid")).toBeLessThan(group.indexOf(".Create("));
    expect(group.indexOf("Assert-ApprovableSid")).toBeLessThan(group.indexOf(".Add("));
  });

  it("forwards the account to the elevated copy as one quoted argument", () => {
    expect(script).toContain(
      "if ($ApproveUserSid) { $forwardArgs += @('-ApproveUserSid', (& $q $ApproveUserSid)) }",
    );
  });

  it("never approves a user during the connection repair, and never touches the file there", () => {
    const guard = body(
      "if ($ApproveUserSid) {\n    if ($ServiceOnly)",
      "Assert-ApprovableSid $ApproveUserSid",
    );
    expect(guard).toContain("[ProvisionError]::new(50");
    const repair = body("if ($ServiceOnly) {\n    if (-not (Get-Service", "exit 0");
    expect(repair).not.toContain("ApproveUserSid");
    expect(repair).not.toContain("ConfigPath");
    expect(repair).not.toContain("Initialize-AccessGroup");
  });
});

describe("a machine.json that was open to every local user", () => {
  it("is not trusted: the secrets are replaced, never kept", () => {
    const reading = body("function Read-ExistingConfig", "# ----------");
    expect(reading).toContain("Test-ConfigOpenToEveryone");
    expect(reading).toContain("WARNING");
    expect(reading).toContain("return $null");
  });

  it("fails closed when the file's access list cannot be read", () => {
    const check = body("function Test-ConfigOpenToEveryone", "function Read-ExistingConfig");
    expect(check).toMatch(/catch \{\s*return \$true\s*\}/);
    expect(check).toContain("$script:BroadSids");
  });
});
