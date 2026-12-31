import { spawnSync } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "../../src/lib/messages";
import { stageBackup, withStagedBackup, type StageRequest } from "../backup";
import { createExclusive, singleEntry } from "../exclusive";
import { elevatedStaging } from "../restore-elevated";
import { ElevationDeclinedError } from "../sql-service";

const run = vi.hoisted(() => ({
  script: vi.fn(),
  sid: "S-1-5-21-1111111111-2222222222-3333333333-1002" as string | undefined,
}));

vi.mock("../sql-service", () => ({
  ElevationDeclinedError: class extends Error {},
  runElevatedSetupScript: run.script,
}));
vi.mock("../user-sid", () => ({ currentAccountUserSid: async () => run.sid }));

const copy = messages.desktopBackup;
const log = { file: "", info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const NAME = `restore-source_${"a".repeat(24)}.bak.tmp`;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

let dir: string;
beforeEach(() => {
  vi.clearAllMocks();
  run.script.mockResolvedValue(0);
  // Canonical: a Windows temp folder often arrives as an 8.3 short name.
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pm-stage-")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Staging as a standard Windows user meets it: creating a file there is denied. */
function closeStaging() {
  const open = fsp.open.bind(fsp);
  vi.spyOn(fsp, "open").mockImplementation(async (...args: Parameters<typeof open>) => {
    if (args[1] === "wx" && String(args[0]).includes(`${path.sep}Staging${path.sep}`)) {
      throw Object.assign(new Error("denied"), { code: "EPERM" });
    }
    return open(...args);
  });
}

const picked = () => {
  const file = path.join(dir, "old pc.bak");
  fs.writeFileSync(file, "backup bytes");
  return file;
};

const isRemoteDrive = async () => false;

describe("staging the picked backup", () => {
  it("copies it itself when the folder can be written, and removes the copy", async () => {
    const elevate = vi.fn();
    const staged = await stageBackup(picked(), { backupDir: dir, log, elevate, isRemoteDrive });
    expect(fs.readFileSync(staged.file, "utf8")).toBe("backup bytes");
    await staged.dispose();
    expect(fs.existsSync(staged.file)).toBe(false);
    expect(elevate).not.toHaveBeenCalled();
  });

  it("asks for an elevated copy bound to the bytes this user picked", async () => {
    closeStaging();
    const file = picked();
    const remove = vi.fn(async () => undefined);
    const elevate = vi.fn<(request: StageRequest) => Promise<() => Promise<void>>>(
      async () => remove,
    );
    const staged = await stageBackup(file, { backupDir: dir, log, elevate, isRemoteDrive });
    const [request] = elevate.mock.calls[0]!;
    expect(request).toMatchObject({ source: file, sha256: sha256("backup bytes"), backupDir: dir });
    expect(request.name).toMatch(/^restore-source_[0-9a-f]{24}\.bak\.tmp$/);
    expect(staged.file).toBe(path.join(dir, "Staging", request.name));
    await staged.dispose();
    expect(remove).toHaveBeenCalled();
  });

  it("never asks for approval for a network path or a link", async () => {
    closeStaging();
    const elevate = vi.fn();
    await expect(
      stageBackup("\\\\server\\share\\a.bak", { backupDir: dir, log, elevate, isRemoteDrive }),
    ).rejects.toThrow(copy.restoreFromNetwork);
    picked();
    const link = path.join(dir, "link");
    fs.symlinkSync(dir, link, "junction");
    await expect(
      stageBackup(path.join(link, "old pc.bak"), { backupDir: dir, log, elevate, isRemoteDrive }),
    ).rejects.toThrow(copy.restoreLinked);
    expect(elevate).not.toHaveBeenCalled();
  });

  it("refuses a mapped drive before the file is read or approval is asked", async () => {
    closeStaging();
    const file = picked();
    const lstat = vi.spyOn(fsp, "lstat");
    const elevate = vi.fn();
    await expect(
      stageBackup(file, { backupDir: dir, log, elevate, isRemoteDrive: async () => true }),
    ).rejects.toThrow(copy.restoreFromNetwork);
    expect(lstat).not.toHaveBeenCalled();
    expect(elevate).not.toHaveBeenCalled();
  });

  it("says the folder is not set up when there is none and none can be made", async () => {
    const file = picked();
    vi.spyOn(fsp, "mkdir").mockRejectedValue(Object.assign(new Error("denied"), { code: "EPERM" }));
    await expect(stageBackup(file, { backupDir: dir, log })).rejects.toThrow(
      copy.restoreFolderMissing,
    );
  });

  it("removes the copy before the lock is released, also when the restore fails", async () => {
    const lock = createExclusive();
    const order: string[] = [];
    const staged = {
      file: "staged",
      dispose: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push("removed");
      },
    };
    const task = lock.run(() =>
      withStagedBackup(
        async () => staged,
        async () => {
          throw new Error("safety backup failed");
        },
      ),
    );
    const released = lock.current()!.then(() => order.push("released"));
    await expect(task).rejects.toThrow("safety backup failed");
    await released;
    expect(order).toEqual(["removed", "released"]);
  });

  it("says a restore is in progress instead of queueing a second one", async () => {
    let finish = () => {};
    const task = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const busy = vi.fn(async () => undefined);
    const restore = singleEntry(task, busy);
    const first = restore();
    await restore();
    expect(task).toHaveBeenCalledTimes(1);
    expect(busy).toHaveBeenCalledTimes(1);
    finish();
    await first;
    const next = restore();
    finish();
    await next;
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("is staged before anything else changes", () => {
    const main = fs.readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");
    const stage = main.indexOf("withStagedBackup(stage");
    expect(stage).toBeGreaterThan(-1);
    expect(stage).toBeLessThan(main.indexOf('await backupAndRecord("pre-restore", cfg)'));
  });
});

describe("the elevated copy", () => {
  const programData = "C:\\ProgramData";
  const backupDir = `${programData}\\Modulus\\Backups`;
  const source = "C:\\Users\\O\u2019Brien\\x\u2019; Start-Process calc; \u2019.bak";
  const stage = (request: Partial<StageRequest> = {}) =>
    elevatedStaging({
      scriptPath: "C:\\app\\setup\\stage-restore.ps1",
      beta: false,
      packaged: true,
      log,
    })({ source, sha256: "b".repeat(64), backupDir, name: NAME, ...request });
  beforeEach(() => vi.stubEnv("ProgramData", programData));

  it("hands over the path encoded, so no character of it reaches the elevated command", async () => {
    await stage();
    const [name, script, args] = run.script.mock.calls[0]!;
    expect(name).toBe("stage-restore.ps1");
    expect(script).toBe("C:\\app\\setup\\stage-restore.ps1");
    expect(args.join(" ")).not.toContain("calc");
    expect(args.join(" ")).not.toContain("\u2019");
    const at = args.indexOf("-SourceBase64");
    expect(Buffer.from(args[at + 1], "base64").toString("utf8")).toBe(source);
    expect(args).toEqual(
      expect.arrayContaining(["-DataFolder", "Modulus", "-Name", NAME, "-RequesterSid", run.sid]),
    );
  });

  it.each([
    "C:\\Users\\x\\Backups",
    `${programData}\\Modulus\\Elsewhere`,
    `${programData}\\Modulus\\..\\..\\Users\\x\\Backups`,
    `${programData}\\Modulus Beta\\Backups`,
  ])("does not elevate for the folder %s", async (folder) => {
    await expect(stage({ backupDir: folder })).rejects.toThrow(copy.restoreCopyFailed);
    expect(run.script).not.toHaveBeenCalled();
  });

  it("says an administrator is needed when the approval is refused", async () => {
    run.script.mockRejectedValue(new ElevationDeclinedError());
    await expect(stage()).rejects.toThrow(copy.restoreNeedsAdmin);
  });

  it("keeps the command of a timed-out run out of what is shown and logged", async () => {
    const command = "powershell.exe -EncodedCommand AAAA";
    run.script.mockRejectedValue(
      Object.assign(new Error(`Command failed: ${command}`), { cmd: command, code: null }),
    );
    await expect(stage()).rejects.toThrow(copy.restoreCopyFailed);
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("EncodedCommand");
  });

  it.each([
    [1, copy.restoreCopyFailed],
    [10, copy.restoreNeedsAdmin],
    [21, copy.restoreSetupChanged],
    [31, copy.restoreFromNetwork],
    [32, copy.restoreLinked],
    [33, copy.restoreFileChanged],
    [34, copy.restoreFolderMissing],
    [35, copy.restoreNotABackup],
    [36, copy.restoreCopyFailed],
  ])("explains exit code %i and logs it", async (code, message) => {
    run.script.mockResolvedValue(code);
    await expect(stage()).rejects.toThrow(message);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining(`code ${code}`));
  });

  it("uses the same exit codes as the script", () => {
    const script = fs.readFileSync(
      path.join(__dirname, "..", "setup", "stage-restore.ps1"),
      "utf8",
    );
    const codes = [...script.matchAll(/^\$Exit\w+ = (\d+)/gm)].map((m) => Number(m[1]));
    expect(codes).toEqual([10, 31, 32, 33, 34, 35, 36]);
  });

  it("is packaged and hashed by the build", () => {
    const root = path.join(__dirname, "..", "..");
    for (const file of ["electron-builder.config.cjs", "scripts/desktop/build.mjs"]) {
      expect(fs.readFileSync(path.join(root, file), "utf8")).toContain("stage-restore.ps1");
    }
  });
});

const powershell = path.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;

// The script's own functions, dot-sourced and run as this user: nothing here is elevated.
describe.runIf(process.platform === "win32")("the staging script on Windows PowerShell", () => {
  const script = path.join(__dirname, "..", "setup", "stage-restore.ps1");

  /** 0, or the exit code the function refused with. */
  function refusal(body: string): number {
    const text =
      `. ${literal(script)}\n` +
      `try { ${body}\n 'refusal=0' } catch { $c = $_.Exception.Data['code']; ` +
      `if (-not $c) { $c = 36 }; "refusal=$c" }`;
    const result = spawnSync(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        Buffer.from(text, "utf16le").toString("base64"),
      ],
      { encoding: "utf8", windowsHide: true, timeout: 60_000 },
    );
    const match = /refusal=(\d+)/.exec(result.stdout);
    if (!match) throw new Error(result.stderr);
    return Number(match[1]);
  }
  const check = (file: string) => refusal(`Assert-PickedFile ${literal(file)}`);

  it("accepts a local .bak", () => {
    expect(check(picked())).toBe(0);
  }, 60_000);

  it.each([
    ["\\\\server\\share\\a.bak", 31],
    ["//server/share/a.bak", 31],
    ["\\\\?\\C:\\a.bak", 31],
    ["a.bak", 35],
    ["C:\\folder\\..\\a.bak", 35],
    ["C:\\folder\\notes.txt:stream.bak", 35],
    ["C:\\folder\\a.txt", 35],
  ])(
    "refuses %s",
    (file, code) => {
      expect(check(file)).toBe(code);
    },
    60_000,
  );

  it("refuses a junction anywhere in the path", () => {
    fs.mkdirSync(path.join(dir, "real"));
    fs.writeFileSync(path.join(dir, "real", "a.bak"), "x");
    fs.symlinkSync(path.join(dir, "real"), path.join(dir, "link"), "junction");
    expect(check(path.join(dir, "link", "a.bak"))).toBe(32);
  }, 60_000);

  it("finds a link before it touches the file behind it", () => {
    fs.mkdirSync(path.join(dir, "real"));
    fs.symlinkSync(path.join(dir, "real"), path.join(dir, "link"), "junction");
    expect(check(path.join(dir, "link", "missing.bak"))).toBe(32);
  }, 60_000);

  it("does not take a mounted volume for a link", () => {
    const volume = "Volume{01234567-89ab-cdef-0123-456789abcdef}";
    const is = (target: string) =>
      refusal(`if (-not (Test-VolumeMount ${literal(target)})) { Stop-Staging 99 }`) === 0;
    expect(is(`${volume}\\`)).toBe(true);
    expect(is(`\\??\\${volume}\\`)).toBe(true);
    expect(is(`${volume}\\folder`)).toBe(false);
    expect(is("C:\\folder")).toBe(false);
    expect(is("\\\\server\\share")).toBe(false);
  }, 60_000);

  it("refuses to run its main part without administrator rights", (context) => {
    const admin =
      "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent())" +
      ".IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)";
    const elevated = spawnSync(powershell, ["-NoProfile", "-Command", admin], { encoding: "utf8" });
    if (elevated.stdout.trim() !== "False") context.skip();
    const result = spawnSync(
      powershell,
      [
        ...["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
        ...["-RequireElevated", "-DataFolder", "Modulus", "-Name", NAME],
        ...["-Sha256", "a".repeat(64), "-SourceBase64", "QzpcYS5iYWs="],
      ],
      { windowsHide: true, timeout: 60_000 },
    );
    expect(result.status).toBe(10);
  }, 120_000);

  const copyTo = (source: string, destination: string, checksum: string) =>
    refusal(`Copy-Picked ${literal(source)} ${literal(destination)} ${literal(checksum)}`);

  it("keeps only the bytes that were picked", () => {
    const out = path.join(dir, NAME);
    expect(copyTo(picked(), out, sha256("something else"))).toBe(33);
    expect(fs.existsSync(out)).toBe(false);
    expect(copyTo(picked(), out, sha256("backup bytes"))).toBe(0);
    expect(fs.readFileSync(out, "utf8")).toBe("backup bytes");
  }, 60_000);

  it("neither overwrites nor removes a file planted under the staged name", () => {
    const out = path.join(dir, NAME);
    fs.writeFileSync(out, "planted");
    expect(copyTo(picked(), out, sha256("backup bytes"))).toBe(36);
    expect(fs.readFileSync(out, "utf8")).toBe("planted");
  }, 60_000);

  it("refuses a staging folder that someone else can write to, or own", () => {
    const folder = path.join(dir, "Staging");
    fs.mkdirSync(folder);
    const protect = (extra: string) =>
      `$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
       $acl = New-Object Security.AccessControl.DirectorySecurity
       $acl.SetAccessRuleProtection($true, $false)
       $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')))
       ${extra}
       [IO.Directory]::SetAccessControl(${literal(folder)}, $acl)
       $mine = @($me.Value, [IO.Directory]::GetAccessControl(${literal(folder)}).GetOwner([Security.Principal.SecurityIdentifier]).Value)`;
    const assert = `Assert-ProtectedFolder ${literal(folder)} ${literal(dir)}`;
    const users = (rights: string) =>
      `$users = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-545'
       $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($users, '${rights}', 'Allow')))`;
    expect(refusal(`${protect("")}\n ${assert} $mine`)).toBe(0);
    expect(refusal(`${protect(users("ReadAndExecute"))}\n ${assert} $mine`)).toBe(0);
    expect(refusal(`${protect(users("Write"))}\n ${assert} $mine`)).toBe(34);
    expect(refusal(`${protect("")}\n ${assert} @('S-1-5-18')`)).toBe(34);
  }, 120_000);

  it("lets the person who asked delete the copy, and nothing more", () => {
    const file = picked();
    const sid = "S-1-5-21-1111111111-2222222222-3333333333-1002";
    const body = `Grant-Removal ${literal(file)} '${sid}'
      $rules = [IO.File]::GetAccessControl(${literal(file)}).GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier])
      $rule = @($rules | Where-Object { $_.IdentityReference.Value -eq '${sid}' })
      if ($rule.Count -ne 1 -or ([int] $rule[0].FileSystemRights -band $WriteMask) -ne 0x10000) { Stop-Staging 99 }`;
    expect(refusal(body)).toBe(0);
  }, 60_000);
});
