import { execProc } from "@/lib/db";

export interface StoredLicence {
  licence: unknown;
  checkIn: unknown;
  mark: unknown;
  usage?: unknown;
  stateMac?: string | null;
}

function parseJson(raw: string | null | undefined): Partial<StoredLicence> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredLicence> | null;
    return typeof value === "object" && value !== null ? value : null;
  } catch {
    return null;
  }
}

export async function readStoredLicence(
  machineHash: string,
  userKey?: string,
): Promise<StoredLicence | null> {
  const [row] = await execProc<{ State: string | null; UserState?: string | null }>(
    "usp_Licence_Get",
    userKey ? { MachineHash: machineHash, UserKey: userKey } : { MachineHash: machineHash },
  );
  const machine = parseJson(row?.State);
  if (!machine) return null;
  const user = parseJson(row?.UserState);
  // When a per-user key is supplied, never fall back to machine-level mark/usage/stateMac:
  // those are sealed with another user's markKey and would falsely lock out this Windows account.
  const fallback = userKey ? null : machine;
  return {
    licence: machine.licence ?? null,
    checkIn: machine.checkIn ?? null,
    mark: user?.mark ?? fallback?.mark ?? null,
    usage: user?.usage ?? fallback?.usage ?? null,
    stateMac: user?.stateMac ?? fallback?.stateMac ?? null,
  };
}
