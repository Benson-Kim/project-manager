import { execFile } from "child_process";
import { createHash } from "crypto";
import path from "path";
import { windowsSystemRoot } from "../app-folders";
import { thisHost, type StateStore } from "./state-file";

export const MACHINE_GUID_QUERY = [
  "query",
  String.raw`HKLM\SOFTWARE\Microsoft\Cryptography`,
  "/v",
  "MachineGuid",
  "/reg:64",
] as const;

const GUID = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/;

export function hashMachineGuid(guid: string): string {
  return createHash("sha256").update(`modulus-machine:${guid.trim().toLowerCase()}`).digest("hex");
}

export function parseMachineGuid(regOutput: string): string | null {
  return GUID.exec(regOutput)?.[1] ?? null;
}

const ATTEMPTS = 3;
/** For all attempts together, so that a reg.exe that hangs holds start-up no longer than one did. */
const TIME_LIMIT = 5000;

function queryMachineHash(timeout: number): Promise<string | null> {
  const regExe = path.win32.join(windowsSystemRoot(), "System32", "reg.exe");
  return new Promise((resolve) => {
    // Node throws, rather than calls back, when a scanner or policy stops the process starting.
    try {
      execFile(regExe, MACHINE_GUID_QUERY, { windowsHide: true, timeout }, (error, stdout) => {
        const guid = error ? null : parseMachineGuid(String(stdout));
        resolve(guid ? hashMachineGuid(guid) : null);
      });
    } catch {
      resolve(null);
    }
  });
}

/** reg.exe can fail for a moment, on a busy PC or while a virus scanner holds it. */
export async function readMachineHash(): Promise<string | null> {
  const deadline = Date.now() + TIME_LIMIT;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const hash = await queryMachineHash(left);
    if (hash) return hash;
  }
  return null;
}

/**
 * This PC's id, or the one saved with its licence when it cannot be read today, so that a licensed PC
 * is not treated as an unknown one. Only reads: a state file that failed to open must stay as it is.
 */
export async function machineHashFor(
  store: Pick<StateStore, "read">,
  read: () => Promise<string | null> = readMachineHash,
): Promise<string | null> {
  const current = await read();
  if (current) return current;
  const kept = store.read().machine;
  return kept?.host === thisHost() ? kept.hash : null;
}
