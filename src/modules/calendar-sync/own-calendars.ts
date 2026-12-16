import { registerTodoSavedHook } from "@/lib/todo-sync-hook";
import { after } from "next/server";
import { listMyCalendarConnections } from "./repository/calendar-connection";
import { syncConnection } from "./sync-connection";
import { failureReason } from "./sync-job";
import { calendarSyncRuntime } from "./sync-runtime";
import type { FetchLike } from "./two-way/oauth-client";
import { reportedTimeZone } from "./two-way/person-time-zone";
import type { CalendarSyncConfig } from "./two-way/sync-config";
import type { TokenCipher } from "./two-way/token-crypto";

export type OwnSyncDeps = {
  runtime: { config: CalendarSyncConfig; cipher: TokenCipher };
  fetch: FetchLike;
  clock: () => Date;
  reportedZone: string | null;
};

const passes = new Map<number, { again: boolean }>();

/**
 * Syncs each of one person's connections that can sync without them, one after another. A call
 * made while a pass runs asks for one more pass, so a to-do saved mid-run still goes out.
 */
export async function syncOwnCalendars(userId: number, deps: OwnSyncDeps): Promise<void> {
  const running = passes.get(userId);
  if (running) {
    running.again = true;
    return;
  }
  const pass = { again: true };
  passes.set(userId, pass);
  try {
    while (pass.again) {
      pass.again = false;
      await syncEach(userId, deps);
    }
  } finally {
    passes.delete(userId);
  }
}

async function syncEach(userId: number, deps: OwnSyncDeps): Promise<void> {
  const connections = await listMyCalendarConnections(userId);
  for (const connection of connections) {
    if (connection.status === "reconnect") continue;
    try {
      await syncConnection(userId, connection.calendarConnectionId, {
        config: deps.runtime.config,
        cipher: deps.runtime.cipher,
        fetch: deps.fetch,
        now: deps.clock(),
        reportedZone: deps.reportedZone,
      });
    } catch (err) {
      console.error("[calendar-sync] own sync failed:", {
        calendarConnectionId: connection.calendarConnectionId,
        ...failureReason(err),
      });
    }
  }
}

/**
 * Sends the person's to-dos to their calendars once the reply has gone, so no save waits on a
 * calendar. Callers are write actions, so a read-only licence has already stopped them.
 */
export async function queueOwnCalendarSync(userId: number): Promise<void> {
  const { config, cipher } = calendarSyncRuntime();
  if (!cipher) return;
  const reportedZone = await reportedTimeZone();
  after(() =>
    syncOwnCalendars(userId, {
      runtime: { config, cipher },
      fetch,
      clock: () => new Date(),
      reportedZone,
    }).catch((err: unknown) => {
      console.error("[calendar-sync] own sync failed:", failureReason(err));
    }),
  );
}

registerTodoSavedHook(queueOwnCalendarSync);
