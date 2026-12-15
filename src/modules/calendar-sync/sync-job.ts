import { safeErrorMeta } from "@/lib/log";
import { listActiveConnections } from "./repository/calendar-connection";
import { syncConnection } from "./sync-connection";
import { CalendarError } from "./two-way/calendar-port";
import { OAuthError, type FetchLike } from "./two-way/oauth-client";
import type { CalendarSyncConfig } from "./two-way/sync-config";
import type { TokenCipher } from "./two-way/token-crypto";

const MIN_TOKEN_LENGTH = 32;
const SYNC_CONCURRENCY = 4;

/** The scheduler's bearer token for the server's background sync; null leaves the job switched off. */
export function readSyncJobToken(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const token = env.CALENDAR_SYNC_DISPATCH_TOKEN?.trim();
  return token && token.length >= MIN_TOKEN_LENGTH ? token : null;
}

/** Our own errors carry fixed text; any other error may quote a provider or driver, so only its name and code are kept. */
export function failureReason(reason: unknown): Record<string, string> {
  if (reason instanceof CalendarError || reason instanceof OAuthError) {
    return { name: reason.name, kind: reason.kind, message: reason.message };
  }
  const { name, code } = safeErrorMeta(reason);
  return code ? { name, code } : { name };
}

export type SyncJobSummary = {
  attempted: number;
  synced: number;
  partial: number;
  reconnect: number;
  notSetUp: number;
  failed: number;
};

/**
 * One pass of the server's background sync: every active connection, the longest untried first, each run as
 * its owner in the zone saved with the connection. One connection's failure never stops the others.
 */
export async function syncAllConnections(
  runtime: { config: CalendarSyncConfig; cipher: TokenCipher },
  deps: { fetch: FetchLike; now: Date },
): Promise<SyncJobSummary> {
  const connections = await listActiveConnections();
  const summary: SyncJobSummary = {
    attempted: connections.length,
    synced: 0,
    partial: 0,
    reconnect: 0,
    notSetUp: 0,
    failed: 0,
  };
  for (let i = 0; i < connections.length; i += SYNC_CONCURRENCY) {
    const batch = connections.slice(i, i + SYNC_CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map((c) =>
        syncConnection(c.userId, c.calendarConnectionId, {
          config: runtime.config,
          cipher: runtime.cipher,
          fetch: deps.fetch,
          now: deps.now,
          reportedZone: null,
        }),
      ),
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        summary.failed += 1;
        console.error("[calendar-sync] background sync failed:", {
          calendarConnectionId: batch[index].calendarConnectionId,
          ...failureReason(result.reason),
        });
        return;
      }
      const { state } = result.value;
      if (state === "synced") summary.synced += 1;
      else if (state === "partial") summary.partial += 1;
      else if (state === "reconnect") summary.reconnect += 1;
      else summary.notSetUp += 1;
    });
  }
  return summary;
}
