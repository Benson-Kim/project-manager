import { createHash } from "crypto";
import os from "os";
import { connect, sql, type DbTarget } from "../db";
import type { LicenceMirror, MirroredState } from "./manager";

function parseJson(raw: string | undefined | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function defaultUserKey(): string {
  let username = "unknown";
  try {
    username = os.userInfo().username || "unknown";
  } catch {
    username = process.env.USERNAME || "unknown";
  }
  return createHash("sha256").update(`modulus-user:${username.trim().toLowerCase()}`).digest("hex");
}

export class SqlLicenceMirror implements LicenceMirror {
  private readonly userKey: string;

  constructor(
    private readonly target: DbTarget,
    private readonly machineHash: string,
    userKey?: string,
  ) {
    this.userKey = userKey ?? defaultUserKey();
  }

  async read(): Promise<MirroredState | null> {
    const pool = await connect(this.target, this.target.database, 1);
    try {
      const result = await pool
        .request()
        .input("MachineHash", sql.Char(64), this.machineHash)
        .input("UserKey", sql.NVarChar(128), this.userKey)
        .execute<{ State: string; UserState?: string | null }>("dbo.usp_Licence_Get");
      const machine = parseJson(result.recordset[0]?.State);
      if (!machine) return null;
      const user = parseJson(result.recordset[0]?.UserState);
      return {
        licence: (machine.licence as MirroredState["licence"]) ?? null,
        checkIn: (machine.checkIn as MirroredState["checkIn"]) ?? null,
        mark:
          (user?.mark as MirroredState["mark"]) ?? (machine.mark as MirroredState["mark"]) ?? null,
        usage:
          (user?.usage as MirroredState["usage"]) ??
          (machine.usage as MirroredState["usage"]) ??
          null,
        stateMac:
          (user?.stateMac as MirroredState["stateMac"]) ??
          (machine.stateMac as MirroredState["stateMac"]) ??
          null,
      };
    } finally {
      await pool.close();
    }
  }

  async write(state: MirroredState): Promise<void> {
    const machineState = JSON.stringify({
      licence: state.licence,
      checkIn: state.checkIn,
    });
    const userState = JSON.stringify({
      mark: state.mark,
      usage: state.usage,
      stateMac: state.stateMac ?? null,
    });
    const pool = await connect(this.target, this.target.database, 1);
    try {
      await pool
        .request()
        .input("MachineHash", sql.Char(64), this.machineHash)
        .input("State", sql.NVarChar(sql.MAX), machineState)
        .input("UserKey", sql.NVarChar(128), this.userKey)
        .input("UserState", sql.NVarChar(sql.MAX), userState)
        .execute("internal.usp_Licence_Save");
    } finally {
      await pool.close();
    }
  }
}
