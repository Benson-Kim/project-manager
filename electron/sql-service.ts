import { execFile } from "child_process";
import { existsSync } from "fs";
import path from "path";
import { promisify } from "util";
import {
  isSqlTcpListening,
  queryWindowsSqlServiceState,
  sqlInstanceServiceName,
  startWindowsSqlServiceProcess,
  windowsPowershellPath,
  type ServiceState,
} from "../src/lib/windows-sql-core";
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
  type ElevatedRun,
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
  return windowsPowershellPath(windowsSystemRoot());
}

export type { ServiceState };

/**
 * "missing" only when Windows says there is no such service. A query that fails
 * or times out is unknown; it must not trigger installation or a second start
 * of a service that is already starting.
 */
export async function getServiceState(instanceName: string): Promise<ServiceState> {
  return queryWindowsSqlServiceState(instanceName, windowsSystemRoot());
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
  sqlInstanceServiceName(target.instanceName);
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

/** One Windows approval prompt that changes nothing: proof that an administrator agrees. */
export async function runElevatedApproval(
  scriptPath: string,
  log: Logger,
  beta = APP_BETA,
  packaged = defaultIsPackaged(),
): Promise<number> {
  return runProvisioning(scriptPath, "", log, beta, ["-ApprovalOnly"], packaged);
}

export class ApprovalDeclinedError extends Error {
  constructor() {
    super("Administrator permission was declined.");
    this.name = "ApprovalDeclinedError";
  }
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

const UNCHECKABLE_SETUP_FILE =
  "The setup file that came with this version of Modulus cannot be checked. Reinstall Modulus, then try again.";

/** One UAC prompt for a verified copy of a setup file; resolves with its exit code. */
function runElevatedBootstrap(run: Omit<ElevatedRun, "powershell">): Promise<number> {
  const command = encodeCommand(buildElevatedBootstrap({ powershell: powershellPath(), ...run }));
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
  return elevated(outer);
}

/** Runs one setup file elevated, checked against the hash this build shipped with. */
export async function runElevatedSetupScript(
  name: string,
  source: string,
  args: readonly string[],
  packaged = defaultIsPackaged(),
): Promise<number> {
  const sha256 = await checksum(name, source, packaged);
  if (!sha256) throw new Error(UNCHECKABLE_SETUP_FILE);
  return runElevatedBootstrap({ script: { name, source, sha256 }, args });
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
  if (!scriptHash) throw new Error(UNCHECKABLE_SETUP_FILE);
  const certificatePath = path.join(path.dirname(scriptPath), PUBLISHER_FILE);
  const certificateHash = await checksum(PUBLISHER_FILE, certificatePath, packaged);
  const installerHash = existsSync(sqlInstaller)
    ? await checksum(SQL_MEDIA_FILE, sqlInstaller, packaged)
    : undefined;
  log.info("[repair] requesting elevation for provisioning");
  const code = await runElevatedBootstrap({
    script: { name: PROVISION_FILE, source: scriptPath, sha256: scriptHash },
    certificate: certificateHash
      ? { name: PUBLISHER_FILE, source: certificatePath, sha256: certificateHash }
      : undefined,
    installer: installerHash
      ? { name: SQL_MEDIA_FILE, source: sqlInstaller, sha256: installerHash }
      : undefined,
    args: [...(beta ? ["-Beta"] : []), ...extraArguments],
  });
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

export { ApprovalDeclinedError as ElevationDeclinedError };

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
      throw new ApprovalDeclinedError();
    }
    if (typeof e.code === "number") return e.code;
    throw err;
  }
}

/** Whether something accepts TCP connections there (cheap: no login, no PowerShell). */
export function isListening(host: string, port: number, timeoutMs = 5_000): Promise<boolean> {
  return isSqlTcpListening(host, port, timeoutMs);
}

/**
 * Asks Windows to start the instance's service. Standard users may do this only
 * once provisioning granted it (provision.ps1 Set-ServiceRecovery); false otherwise.
 */
export async function startService(instanceName: string, log: Logger): Promise<boolean> {
  return startWindowsSqlServiceProcess(
    instanceName,
    (name, err) => {
      const e = err as { code?: number | string; stdout?: string; stderr?: string };
      const code = e.code ?? "unknown";
      const output = `${e.stdout?.trim() ?? ""} ${e.stderr?.trim() ?? ""}`.trim();
      log.warn(
        `[database] could not start ${name} (code ${code}): ${output}\n${describeError(err)}`,
      );
    },
    windowsSystemRoot(),
  );
}
