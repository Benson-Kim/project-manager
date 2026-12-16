import type { RecoveryLogger, ServiceState } from "./db-recovery-engine";
import { safeErrorMeta } from "./log";
import {
  isSqlTcpListening,
  queryWindowsSqlServiceState,
  startWindowsSqlServiceProcess,
} from "./windows-sql-core";

export interface SqlServiceAdapter {
  isListening(host: string, port: number, timeoutMs?: number): Promise<boolean>;
  getServiceState(instanceName: string): Promise<ServiceState>;
  startService(instanceName: string, log: RecoveryLogger): Promise<boolean>;
}

/** Whether something accepts TCP connections there (cheap: no login, no PowerShell). */
export function isListening(host: string, port: number, timeoutMs = 5_000): Promise<boolean> {
  return isSqlTcpListening(host, port, timeoutMs);
}

/** Queries a local Windows SQL Server service status without triggering elevated work. */
export async function getServiceState(instanceName: string): Promise<ServiceState> {
  return queryWindowsSqlServiceState(instanceName);
}

/** Asks Windows to start a stopped local SQL Server service when the account has permission. */
export async function startService(instanceName: string, log: RecoveryLogger): Promise<boolean> {
  return startWindowsSqlServiceProcess(instanceName, (name, err) => {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    const code = e.code ?? "unknown";
    const output = `${e.stdout?.trim() ?? ""} ${e.stderr?.trim() ?? ""}`.trim();
    log.warn(
      `[database] could not start ${name} (code ${code}): ${output} ${JSON.stringify(safeErrorMeta(err))}`,
    );
  });
}

export const defaultWindowsSqlServiceAdapter: SqlServiceAdapter = {
  isListening,
  getServiceState,
  startService,
};
