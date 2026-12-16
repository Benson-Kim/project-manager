import { execFile } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ServiceState =
  "running" | "stopped" | "starting" | "stopping" | "paused" | "missing" | "unknown";

/** SystemRoot folder validated as a rooted Windows drive path, defaulting cleanly. */
export function windowsSystemRootDir(): string {
  const root = process.env.SystemRoot || process.env.WINDIR;
  return root && /^[A-Za-z]:\\/.test(root) ? root : "C:\\Windows";
}

/** Full path to 64-bit Windows PowerShell. */
export function windowsPowershellPath(systemRoot = windowsSystemRootDir()): string {
  return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

/** Validated `MSSQL$<Instance>` Windows service name; rejects shell metacharacters. */
export function sqlInstanceServiceName(instanceName: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(instanceName)) {
    throw new Error("Invalid SQL Server instance name.");
  }
  return `MSSQL$${instanceName}`;
}

/** Whether something accepts TCP connections on `host:port` within `timeoutMs`. */
export function isSqlTcpListening(host: string, port: number, timeoutMs = 5_000): Promise<boolean> {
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

/** Queries a local Windows SQL Server service status without triggering elevation. */
export async function queryWindowsSqlServiceState(
  instanceName: string,
  systemRoot = windowsSystemRootDir(),
): Promise<ServiceState> {
  const name = sqlInstanceServiceName(instanceName);
  const command =
    "$sys = [Environment]::GetFolderPath('System'); " +
    "$win = [Environment]::GetFolderPath('Windows'); " +
    "$env:PSModulePath = Join-Path $sys 'WindowsPowerShell\\v1.0\\Modules'; " +
    '$env:PATH = "$sys;$win"; ' +
    `try { (Get-Service -Name '${name}' -ErrorAction Stop).Status } ` +
    "catch { if ($_.FullyQualifiedErrorId -like 'NoServiceFoundForGivenName*') { 'Missing' } else { exit 1 } }";
  try {
    const { stdout } = await execFileAsync(
      windowsPowershellPath(systemRoot),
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
 * Starts a local Windows SQL Server service via `sc.exe start` and returns false with diagnostic
 * details when start fails for reasons other than already-running (`ERROR_SERVICE_ALREADY_RUNNING`).
 */
export async function startWindowsSqlServiceProcess(
  instanceName: string,
  onStartFailure: (name: string, err: unknown) => void,
  systemRoot = windowsSystemRootDir(),
): Promise<boolean> {
  const name = sqlInstanceServiceName(instanceName);
  const executable = path.join(systemRoot, "System32", "sc.exe");
  try {
    await execFileAsync(executable, ["start", name], { windowsHide: true, timeout: 30_000 });
    return true;
  } catch (err) {
    const e = err as { code?: number | string };
    // ERROR_SERVICE_ALREADY_RUNNING: Windows won the race; still wait for SQL readiness.
    if (e.code === 1056) return true;
    onStartFailure(name, err);
    return false;
  }
}
