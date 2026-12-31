import { cache } from "react";
import { z } from "zod";
import { execProc } from "../db";

const rowSchema = z.object({
  DueSoonDays: z.number().int(),
  IdleTimeoutMinutes: z.number().int(),
  ShowSectionMarkers: z.coerce.boolean(),
});

/** The signed-in user's own settings (migrations 059, 060, 158); the defaults when never saved. */
export interface UserPreference {
  /** A to-do due within this many days counts as "Due soon". */
  dueSoonDays: number;
  /** Idle minutes before the user is signed out; 0 = Never. */
  idleTimeoutMinutes: number;
  /** Whether the project menu shows what each page holds. */
  showSectionMarkers: boolean;
}

export const getUserPreference = cache(async (userId: number): Promise<UserPreference> => {
  const rows = await execProc("usp_UserPreference_Get", { ActorUserId: userId });
  const row = rowSchema.parse(rows[0]);
  return {
    dueSoonDays: row.DueSoonDays,
    idleTimeoutMinutes: row.IdleTimeoutMinutes,
    showSectionMarkers: row.ShowSectionMarkers,
  };
});

export async function setShowSectionMarkers(userId: number, show: boolean): Promise<void> {
  await execProc("usp_UserPreference_SetSectionMarkers", {
    ActorUserId: userId,
    ShowSectionMarkers: show,
  });
}

export async function setDueSoonDays(userId: number, dueSoonDays: number): Promise<void> {
  await execProc("usp_UserPreference_SetDueSoonDays", {
    ActorUserId: userId,
    DueSoonDays: dueSoonDays,
  });
}

export async function setIdleTimeout(
  userId: number,
  idleTimeoutMinutes: number,
  ipAddress?: string | null,
): Promise<void> {
  await execProc("usp_UserPreference_SetIdleTimeout", {
    ActorUserId: userId,
    IdleTimeoutMinutes: idleTimeoutMinutes,
    ...(ipAddress !== undefined ? { IpAddress: ipAddress } : {}),
  });
}
