import { execFile } from "child_process";
import { existsSync } from "fs";
import net from "net";
import path from "path";
import { promisify } from "util";
import { APP_BETA, windowsProgramData, windowsSystemRoot } from "./app-folders";
import { describeError } from "./describe-error";
import {
  PROVISION_FILE,
  PUBLISHER_FILE,
  SETUP_FILE_UNVERIFIED,
  SQL_MEDIA_FILE,
  buildElevatedBootstrap,
  encodeCommand,
  hashFile,
  isAppDataRoot,
} from "./elevated-setup";
import type { Logger } from "./log";
import { SETUP_HASHES } from "./setup-hashes";
import { isApprovableUserSid } from "./user-sid";

const execFileAsync = promisify(execFile);

function defaultIsPackaged(): boolean {
  return (
    Boolean(process.versions.electron) &&
    !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp
  );
}

/** 64-bit Windows PowerShell, regardless of how we were started. */
function powershellPath(): string {
  return path.join(windowsSystemRoot(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export type ServiceState =
  "running" | "stopped" | "starting" | "stopping" | "paused" | "missing" | "unknown";

function serviceName(instanceName: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(instanceName)) {
    throw new Error("Invalid SQL Server instance name.");
  }
  return `MSSQL$${instanceName}`;
}

/**
 * "missing" only when Windows says there is no such service. A query that fails
 * or times out is unknown; it must not trigger installation or a second start
 * of a service that is already starting.
 */
export async function getServiceState(instanceName: string): Promise<ServiceState> {
  const name = serviceName(instanceName);
  const command =
    "$sys = [Environment]::GetFolderPath('System'); " +
    "$win = [Environment]::GetFolderPath('Windows'); " +
    "$env:PSModulePath = Join-Path $sys 'WindowsPowerShell\\v1.0\\Modules'; " +
    '$env:PATH = "$sys;$win"; ' +
    `try { (Get-Service -Name '${name}' -ErrorAction Stop).Status } ` +
    "catch { if ($_.FullyQualifiedErrorId -like 'NoServiceFoundForGivenName*') { 'Missing' } else { exit 1 } }";
  try {
    const { stdout } = await execFileAsync(
      powershellPath(),
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { windowsHide: true, timeout: 30_000 },
    );
    const status = stdout.trim().toLowerCase();
    const states: Record<string, ServiceState> = {
      running: "running",
      stopped: "stopped",
      startpending: "starting",
      stoppending: "stopping",
      paused: "paused",
      missing: "missing",
    };
    return states[status] ?? "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Run the provisioning script elevated (one UAC prompt) and wait for it.
 * Used when the installer's database step failed or the engine broke later.
 * Resolves with the script's exit code; rejects if the user declines UAC.
 */
export async function runElevatedRepair(
  scriptPath: string,
  sqlInstaller: string,
  log: Logger,
  beta = APP_BETA,
  packaged = defaultIsPackaged(),
  approveUserSid?: string,
): Promise<number> {
  if (approveUserSid && !isApprovableUserSid(approveUserSid)) {
    throw new Error("The Windows user to approve is not a valid account.");
  }
  const approval = approveUserSid ? ["-ApproveUserSid", approveUserSid] : [];
  return runProvisioning(scriptPath, sqlInstaller, log, beta, approval, packaged);
}

/** Repairs the existing service only; never resets SQL logins or machine.json. */
export async function runElevatedServiceRepair(
  scriptPath: string,
  sqlInstaller: string,
  target: { instanceName: string; port: number; dataRoot: string },
  log: Logger,
  beta = APP_BETA,
  packaged = defaultIsPackaged(),
): Promise<number> {
  serviceName(target.instanceName);
  if (packaged && !/^PROJECTMGR$/i.test(target.instanceName)) {
    throw new Error("Invalid SQL Server instance name.");
  }
  if (!Number.isInteger(target.port) || target.port < 1 || target.port > 65535) {
    throw new Error("Invalid SQL Server port.");
  }
  if (!target.dataRoot || /["\r\n]/.test(target.dataRoot)) {
    throw new Error("Invalid database configuration folder.");
  }
  const programData = windowsProgramData();
  const own = isAppDataRoot(target.dataRoot, programData, beta);
  if (!own) {
    log.warn("[repair] the configuration folder is not the app's own; the setup uses its default");
  }
  return runProvisioning(
    scriptPath,
    sqlInstaller,
    log,
    beta,
    [
      "-ServiceOnly",
      "-InstanceName",
      target.instanceName,
      "-Port",
      String(target.port),
      ...(own ? ["-DataRoot", target.dataRoot] : []),
    ],
    packaged,
  );
}

async function checksum(
  name: string,
  source: string,
  packaged: boolean,
): Promise<string | undefined> {
  if (SETUP_HASHES) return SETUP_HASHES[name];
  if (packaged) {
    throw new Error(
      "The setup checksums for this packaged build are missing. Reinstall Modulus, then try again.",
    );
  }
  return existsSync(source) ? hashFile(source) : undefined;
}

async function runProvisioning(
  scriptPath: string,
  sqlInstaller: string,
  log: Logger,
  beta: boolean,
  extraArguments: readonly string[] = [],
  packaged = defaultIsPackaged(),
): Promise<number> {
  const scriptHash = await checksum(PROVISION_FILE, scriptPath, packaged);
  if (!scriptHash) {
    throw new Error(
      "The setup file that came with this version of Modulus cannot be checked. Reinstall Modulus, then try again.",
    );
  }
  const certificatePath = path.join(path.dirname(scriptPath), PUBLISHER_FILE);
  const certificateHash = await checksum(PUBLISHER_FILE, certificatePath, packaged);
  const installerHash = existsSync(sqlInstaller)
    ? await checksum(SQL_MEDIA_FILE, sqlInstaller, packaged)
    : undefined;
  const command = encodeCommand(
    buildElevatedBootstrap({
      powershell: powershellPath(),
      script: { name: PROVISION_FILE, source: scriptPath, sha256: scriptHash },
      certificate: certificateHash
        ? { name: PUBLISHER_FILE, source: certificatePath, sha256: certificateHash }
        : undefined,
      installer: installerHash
        ? { name: SQL_MEDIA_FILE, source: sqlInstaller, sha256: installerHash }
        : undefined,
      args: [...(beta ? ["-Beta"] : []), ...extraArguments],
    }),
  );
  const inner = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${command}`;
  const outer =
    "$ErrorActionPreference = 'Stop'; " +
    "$sys = [Environment]::GetFolderPath('System'); " +
    "$win = [Environment]::GetFolderPath('Windows'); " +
    "$env:PSModulePath = Join-Path $sys 'WindowsPowerShell\\v1.0\\Modules'; " +
    '$env:PATH = "$sys;$win"; ' +
    "try { " +
    "$p = Start-Process -FilePath (Join-Path $sys 'WindowsPowerShell\\v1.0\\powershell.exe') " +
    `-ArgumentList '${inner}' -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode ` +
    "} catch { " +
    "$ex = $_.Exception; " +
    "while ($ex) { " +
    "if ($ex -is [System.ComponentModel.Win32Exception] -and $ex.NativeErrorCode -eq 1223) { exit 1223 }; " +
    "$ex = $ex.InnerException " +
    "}; throw }";
  log.info("[repair] requesting elevation for provisioning");
  const code = await elevated(outer);
  if (code === ENGINE_SETUP_FILES_MISSING) {
    throw new Error(
      "This PC needs the full Modulus installer to set up its database engine. Run it once, then open Modulus again.",
    );
  }
  if (code === SETUP_FILE_REJECTED) {
    log.error(
      "[repair] provisioning refused a setup file that failed its checks; see provision.log",
    );
    throw new Error(
      "Modulus could not confirm that its database engine's setup file is genuine, so it was not run. Download the full Modulus installer again and run it. Details are in provision.log.",
    );
  }
  if (code === SETUP_FILE_UNVERIFIED) {
    log.error(
      "[repair] a setup file did not match the one this build shipped with; nothing was run",
    );
    throw new Error(
      "The setup files on this PC are not the ones that came with this version of Modulus, so they were not run. Reinstall Modulus, then try again.",
    );
  }
  return code;
}

// provision.ps1 exits with this when the engine must be installed but this copy of Modulus came
// from an update, which leaves the SQL Server setup files out.
const ENGINE_SETUP_FILES_MISSING = 20;
// provision.ps1 exits with this when a setup file it was given fails a check: the SQL Server
// media's hash or Microsoft signature, or the publisher certificate. Nothing was run.
const SETUP_FILE_REJECTED = 22;

async function elevated(command: string): Promise<number> {
  try {
    await execFileAsync(powershellPath(), ["-NoProfile", "-NonInteractive", "-Command", command], {
      windowsHide: true,
      timeout: 60 * 60_000,
    });
    return 0;
  } catch (err) {
    const e = err as { code?: number; stderr?: string };
    if (
      e.code === 1223 ||
      (e.stderr && /canceled by the user|operation was canceled/i.test(e.stderr))
    ) {
      throw new Error("Administrator permission was declined.");
    }
    if (typeof e.code === "number") return e.code;
    throw err;
  }
}

/** Whether something accepts TCP connections there (cheap: no login, no PowerShell). */
export function isListening(host: string, port: number, timeoutMs = 5_000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/**
 * Asks Windows to start the instance's service. Standard users may do this only
 * once provisioning granted it (provision.ps1 Set-ServiceRecovery); false otherwise.
 */
export async function startService(instanceName: string, log: Logger): Promise<boolean> {
  const name = serviceName(instanceName);
  const executable = path.join(windowsSystemRoot(), "System32", "sc.exe");
  try {
    await execFileAsync(executable, ["start", name], { windowsHide: true, timeout: 30_000 });
    return true;
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    // ERROR_SERVICE_ALREADY_RUNNING: Windows won the race; still wait for SQL readiness.
    if (e.code === 1056) return true;
    const code = e.code ?? "unknown";
    const output = `${e.stdout?.trim() ?? ""} ${e.stderr?.trim() ?? ""}`.trim();
    log.warn(`[database] could not start ${name} (code ${code}): ${output}\n${describeError(err)}`);
    return false;
  }
}
