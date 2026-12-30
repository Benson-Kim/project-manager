import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeCommand } from "../elevated-setup";
import {
  ApprovalDeclinedError,
  getServiceState,
  runElevatedApproval,
  runElevatedRepair,
  runElevatedServiceRepair,
  startService,
} from "../sql-service";

const ps = vi.hoisted(() => ({
  answer: "Running",
  error: null as (Error & { code?: number; stdout?: string; stderr?: string }) | null,
  exec: vi.fn(),
}));

vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  return { ...actual, execFile: ps.exec };
});
vi.mock("../setup-hashes", () => ({
  SETUP_HASHES: {
    "provision.ps1": "a".repeat(64),
    "publisher.cer": "b".repeat(64),
    "SQLEXPR_x64_ENU.exe": "c".repeat(64),
  },
}));

function elevatedScript(call = 0): string {
  const outer = String(ps.exec.mock.calls[call][1].at(-1));
  const encoded = outer.match(/-EncodedCommand ([A-Za-z0-9+/=]+)'/)?.[1] ?? "";
  return `${outer}\n${decodeCommand(encoded)}`;
}

const log = { file: "", info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  ps.answer = "Running";
  ps.error = null;
  ps.exec.mockImplementation(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      callback: (err: Error | null, out?: { stdout: string; stderr: string }) => void,
    ) => {
      if (ps.error) callback(ps.error);
      else callback(null, { stdout: `${ps.answer}\r\n`, stderr: "" });
    },
  );
});

describe("getServiceState", () => {
  it.each([
    ["Running", "running"],
    ["Stopped", "stopped"],
    ["StartPending", "starting"],
    ["StopPending", "stopping"],
    ["Paused", "paused"],
    ["Missing", "missing"],
    ["unrecognised", "unknown"],
  ])("maps %s without treating pending as stopped", async (answer, expected) => {
    ps.answer = answer;
    expect(await getServiceState("PROJECTMGR")).toBe(expected);
  });

  it("treats a failed or timed-out query as unknown, never as a missing service", async () => {
    ps.error = Object.assign(new Error("Command failed"), { killed: true });
    expect(await getServiceState("PROJECTMGR")).toBe("unknown");
  });

  it("rejects a service name containing PowerShell before launching a process", async () => {
    await expect(getServiceState("x'; Write-Host x")).rejects.toThrow("Invalid");
    expect(ps.exec).not.toHaveBeenCalled();
  });
});

describe("startService", () => {
  it("starts the configured instance with an explicit executable path and argument array", async () => {
    expect(await startService("PROJECTMGR", log)).toBe(true);
    expect(ps.exec.mock.calls[0][0]).toMatch(/System32[/\\]sc\.exe$/);
    expect(ps.exec.mock.calls[0][1]).toEqual(["start", "MSSQL$PROJECTMGR"]);
  });

  it("accepts ERROR_SERVICE_ALREADY_RUNNING when Windows wins the start race", async () => {
    ps.error = Object.assign(new Error("already running"), { code: 1056 });
    expect(await startService("PROJECTMGR", log)).toBe(true);
  });

  it("logs the Windows exit code and service error output on access denial", async () => {
    ps.error = Object.assign(new Error("Command failed"), {
      code: 5,
      stdout: "OpenService FAILED 5: Access is denied.",
    });
    expect(await startService("PROJECTMGR", log)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Access is denied"));
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("code 5"));
  });
});

describe("administrator approval", () => {
  it("asks Windows once and runs nothing but the approval", async () => {
    expect(await runElevatedApproval("provision.ps1", log, true)).toBe(0);
    const command = elevatedScript();
    expect(command).toContain("-Verb RunAs");
    expect(command).toContain("'-Beta', '-ApprovalOnly'");
    expect(command).not.toContain("-SqlInstaller");
  });

  it("tells a declined prompt from a failure", async () => {
    ps.error = Object.assign(new Error("Command failed"), { code: 1223 });
    await expect(runElevatedApproval("provision.ps1", log)).rejects.toBeInstanceOf(
      ApprovalDeclinedError,
    );
    ps.error = Object.assign(new Error("Command failed"), { code: 10 });
    expect(await runElevatedApproval("provision.ps1", log)).toBe(10);
  });
});

describe("service-only repair", () => {
  const target = { instanceName: "PROJECTMGR", port: 14330, dataRoot: "C:\\ProgramData\\Modulus" };

  it("passes the service-only switch, current instance, port and data root to elevated provisioning", async () => {
    expect(
      await runElevatedServiceRepair("C:\\Modulus\\provision.ps1", "C:\\sql.exe", target, log),
    ).toBe(0);
    const command = elevatedScript();
    expect(command).toContain(
      "'-ServiceOnly', '-InstanceName', 'PROJECTMGR', '-Port', '14330', '-DataRoot', 'C:\\ProgramData\\Modulus'",
    );
    expect(command).toContain("-Verb RunAs");
    expect(command).toContain("$ErrorActionPreference = 'Stop'");
  });

  it("asks for the beta setup only from a beta app", async () => {
    await runElevatedRepair("provision.ps1", "sql.exe", log);
    await runElevatedRepair("provision.ps1", "sql.exe", log, true);
    const [client, beta] = [elevatedScript(0), elevatedScript(1)];
    expect(client).not.toContain("-Beta");
    expect(beta).toContain("'-Beta'");
  });

  describe("approving a Windows user", () => {
    const sid = "S-1-5-21-1004336348-1177238915-682003330-1002";

    it("passes a valid account SID as a quoted switch value after -Beta", async () => {
      await runElevatedRepair("provision.ps1", "sql.exe", log, true, false, sid);
      expect(elevatedScript()).toContain(`'-Beta', '-ApproveUserSid', '${sid}'`);
    });

    it("passes it for a client build too", async () => {
      await runElevatedRepair("provision.ps1", "sql.exe", log, false, false, sid);
      const command = elevatedScript();
      expect(command).toContain(`'-ApproveUserSid', '${sid}'`);
      expect(command).not.toContain("-Beta");
    });

    it.each([[undefined], [""]])("adds no switch when the value is %j", async (value) => {
      await runElevatedRepair("provision.ps1", "sql.exe", log, false, false, value);
      expect(elevatedScript()).not.toContain("ApproveUserSid");
    });

    it.each([
      ["Everyone", "S-1-1-0"],
      ["Users", "S-1-5-32-545"],
      ["Administrators", "S-1-5-32-544"],
      ["a short account SID", "S-1-5-21-1-2-3"],
      ["a built-in RID", "S-1-5-21-1004336348-1177238915-682003330-501"],
      ["an injected value", `${sid}'; Remove-Item C:\\ -Recurse; '`],
      ["a second switch", `${sid} -Beta`],
    ])("rejects %s before anything runs", async (_label, bad) => {
      await expect(
        runElevatedRepair("provision.ps1", "sql.exe", log, false, false, bad),
      ).rejects.toThrow("not a valid account");
      expect(ps.exec).not.toHaveBeenCalled();
    });

    it("never gives the service-only repair a user to approve", async () => {
      await runElevatedServiceRepair(
        "provision.ps1",
        "sql.exe",
        { instanceName: "PROJECTMGR", port: 14330, dataRoot: "C:\\ProgramData\\Modulus" },
        log,
      );
      expect(elevatedScript()).not.toContain("ApproveUserSid");
    });
  });

  it("keeps normal first-install provisioning separate", async () => {
    expect(await runElevatedRepair("C:\\provision.ps1", "C:\\sql.exe", log)).toBe(0);
    expect(elevatedScript()).not.toContain("-ServiceOnly");
  });

  it("hands the SQL Server setup file over only when this copy of Modulus has it", async () => {
    await runElevatedRepair("C:\provision.ps1", process.execPath, log);
    expect(elevatedScript(0)).toContain("-SqlInstaller");
    await runElevatedRepair("C:\provision.ps1", "C:\missing\sql.exe", log);
    expect(elevatedScript(1)).not.toContain("-SqlInstaller");
  });

  it("explains in plain words when the engine needs the full installer", async () => {
    ps.error = Object.assign(new Error("failed"), { code: 20 });
    await expect(runElevatedRepair("C:\provision.ps1", "C:\missing\sql.exe", log)).rejects.toThrow(
      "This PC needs the full Modulus installer",
    );
  });

  it("does not send a PC to the full installer when a setup file failed its checks", async () => {
    ps.error = Object.assign(new Error("failed"), { code: 22 });
    const repair = runElevatedRepair("C:\provision.ps1", "C:\media\sql.exe", log);
    await expect(repair).rejects.toThrow(
      "could not confirm that its database engine's setup file is genuine",
    );
    await expect(
      runElevatedRepair("C:\provision.ps1", "C:\media\sql.exe", log),
    ).rejects.not.toThrow("needs the full Modulus installer");
  });

  it("propagates the repair exit code instead of reporting success", async () => {
    ps.error = Object.assign(new Error("failed"), { code: 40 });
    expect(await runElevatedServiceRepair("script.ps1", "sql.exe", target, log)).toBe(40);
  });

  it("handles a declined administrator prompt", async () => {
    ps.error = Object.assign(new Error("failed"), {
      code: 1,
      stderr: "The operation was canceled by the user.",
    });
    await expect(runElevatedServiceRepair("script.ps1", "sql.exe", target, log)).rejects.toThrow(
      "declined",
    );
  });

  it("sanitizes PSModulePath and PATH in getServiceState and elevated wrapper", async () => {
    await getServiceState("PROJECTMGR");
    const stateCmd = String(ps.exec.mock.calls[0][1].at(-1));
    expect(stateCmd).toContain(
      "$env:PSModulePath = Join-Path $sys 'WindowsPowerShell\\v1.0\\Modules'",
    );
    expect(stateCmd).toContain('$env:PATH = "$sys;$win"');

    await runElevatedRepair("C:\\provision.ps1", "C:\\sql.exe", log);
    const outer = String(ps.exec.mock.calls[1][1].at(-1));
    expect(outer).toContain(
      "$env:PSModulePath = Join-Path $sys 'WindowsPowerShell\\v1.0\\Modules'",
    );
    expect(outer).toContain('$env:PATH = "$sys;$win"');
  });

  it("restricts packaged service repair to PROJECTMGR and channel-matches DataRoot", async () => {
    await expect(
      runElevatedServiceRepair(
        "script.ps1",
        "sql.exe",
        { ...target, instanceName: "OTHER" },
        log,
        false,
        true,
      ),
    ).rejects.toThrow("Invalid SQL Server instance name");

    await runElevatedServiceRepair(
      "script.ps1",
      "sql.exe",
      { ...target, dataRoot: "C:\\ProgramData\\Modulus" },
      log,
      true,
      true,
    );
    expect(elevatedScript()).not.toContain("-DataRoot");
    expect(log.warn).toHaveBeenCalled();
  });

  it("rejects invalid arguments before requesting elevation", async () => {
    for (const invalid of [
      { ...target, port: 0 },
      { ...target, instanceName: "x;exit" },
      { ...target, dataRoot: 'x" -Command evil' },
    ]) {
      await expect(runElevatedServiceRepair("script.ps1", "sql.exe", invalid, log)).rejects.toThrow(
        "Invalid",
      );
    }
    expect(ps.exec).not.toHaveBeenCalled();
  });
});
