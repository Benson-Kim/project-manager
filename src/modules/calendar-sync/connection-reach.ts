import { safeErrorMeta } from "@/lib/log";
import {
  type CalendarConnectionSummary,
  getConnectionForSync,
} from "./repository/calendar-connection";
import type { SyncRuntime } from "./sync-runtime";
import type { CalendarSyncConfig } from "./two-way/sync-config";
import { SealedValueError } from "./two-way/token-crypto";

/** `reachable` is false for a sign-in that was saved for another computer or Windows user. */
export type ReachableConnection = CalendarConnectionSummary & { reachable: boolean };

/** Where each computer has its own key, a sign-in that does not open here was made elsewhere. */
export function sealedElsewhere(err: unknown, config: CalendarSyncConfig): boolean {
  return err instanceof SealedValueError && config.keyPerComputer;
}

/** Only "made elsewhere" says no; a check that fails for another reason is left to the next sync. */
async function opensHere(
  actorUserId: number,
  calendarConnectionId: number,
  { config, cipher }: SyncRuntime,
): Promise<boolean> {
  if (!cipher || !config.keyPerComputer) return true;
  try {
    const connection = await getConnectionForSync(actorUserId, calendarConnectionId);
    cipher.open(connection.sealedRefreshToken, {
      userId: connection.userId,
      purpose: connection.provider,
    });
  } catch (err) {
    if (sealedElsewhere(err, config)) return false;
    console.warn("[calendar-sync] a saved sign-in could not be checked:", safeErrorMeta(err));
  }
  return true;
}

/** The person's connections, each with a plain yes or no; no token leaves this function. */
export function withReach(
  actorUserId: number,
  connections: readonly CalendarConnectionSummary[],
  runtime: SyncRuntime,
): Promise<ReachableConnection[]> {
  return Promise.all(
    connections.map(async (connection) => ({
      ...connection,
      reachable: await opensHere(actorUserId, connection.calendarConnectionId, runtime),
    })),
  );
}
