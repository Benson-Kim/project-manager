import { AppError } from "@/lib/errors";
import { dayInZone, isValidTimeZone } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import { publicOrigin } from "./feed-origin";
import { loadTodoEvents } from "./load-todo-events";
import {
  applyLinkChanges,
  type ConnectionForSync,
  getConnectionForSync,
  listEventLinks,
  recordSync,
  recordSyncAttempt,
  setConnectionCalendar,
} from "./repository/calendar-connection";
import { feedWindow } from "./todo-events";
import { CalendarError, type CalendarPort } from "./two-way/calendar-port";
import { googleCalendar } from "./two-way/google-calendar";
import { icloudCalendar } from "./two-way/icloud-calendar";
import { microsoftCalendar } from "./two-way/microsoft-calendar";
import { type FetchLike, OAuthError, refreshAccess } from "./two-way/oauth-client";
import { type CalendarSyncConfig, providerReady } from "./two-way/sync-config";
import type { EventKey } from "./two-way/sync-plan";
import { runSync } from "./two-way/sync-run";
import { createTodoMover } from "./two-way/todo-mover";
import { SealedValueError, type TokenCipher } from "./two-way/token-crypto";

export const RECONNECT_MESSAGE = messages.calendarSync.twoWay.reconnect;
export const UNEXPECTED_FAILURE = "The sync stopped unexpectedly.";

export type SyncDeps = {
  config: CalendarSyncConfig;
  cipher: TokenCipher;
  fetch: FetchLike;
  now: Date;
  /** The zone the person's browser reports; null in the background job. */
  reportedZone: string | null;
};

export type SyncResult =
  | { state: "synced" | "partial"; movedBack: EventKey[] }
  | { state: "reconnect" | "not-set-up" | "elsewhere" };

type OpenedPort = { port: CalendarPort; rotatedToken: string | null };

const inFlight = new Map<string, Promise<SyncResult>>();

/**
 * One sync of one connection; a second call by the same person for the same connection joins the
 * running one. The key carries the actor, so nobody joins a run whose ownership check they skipped.
 */
export function syncConnection(
  actorUserId: number,
  calendarConnectionId: number,
  deps: SyncDeps,
): Promise<SyncResult> {
  const key = `${actorUserId}:${calendarConnectionId}`;
  const running = inFlight.get(key);
  if (running) return running;
  const run = syncOnce(actorUserId, calendarConnectionId, deps).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function syncOnce(
  actorUserId: number,
  calendarConnectionId: number,
  deps: SyncDeps,
): Promise<SyncResult> {
  let connection = await getConnectionForSync(actorUserId, calendarConnectionId);
  if (!providerReady(deps.config, connection.provider)) {
    await recordAttemptQuietly(actorUserId, connection, null);
    return { state: "not-set-up" };
  }
  const zone =
    deps.reportedZone && isValidTimeZone(deps.reportedZone)
      ? deps.reportedZone
      : connection.timeZone;

  let opened: OpenedPort;
  try {
    opened = await openPort(connection, deps, zone);
  } catch (err) {
    if (err instanceof SealedValueError && deps.config.keyPerComputer)
      return { state: "elsewhere" };
    if (needsReconnect(err)) return markReconnect(actorUserId, connection);
    await recordAttemptQuietly(actorUserId, connection, failureText(err));
    throw err;
  }

  const today = dayInZone(zone, deps.now);
  const window = feedWindow(today);
  try {
    const [wanted, links] = await Promise.all([
      loadTodoEvents({
        actorUserId,
        projectId: null,
        onlyMine: true,
        window,
        today,
        origin: publicOrigin(),
      }),
      listEventLinks(actorUserId, calendarConnectionId, window.from),
    ]);
    const outcome = await runSync({
      port: opened.port,
      store: {
        setCalendar: async (calendarId) => {
          const rowVer = await setConnectionCalendar(actorUserId, connection, calendarId);
          connection = { ...connection, calendarId, cursor: null, rowVer };
        },
        saveLinks: (changes) => applyLinkChanges(actorUserId, calendarConnectionId, changes),
      },
      calendarId: connection.calendarId,
      cursor: connection.cursor,
      links,
      wanted,
      timeZone: zone,
      window,
      mover: createTodoMover({ actorUserId, timeZone: zone, wanted, now: deps.now }),
    });
    // The account was just read, so a refusal here is about one event, not a reason to reconnect.
    if (outcome.stoppedBy && !outcome.progressed)
      throw new CalendarError("unavailable", outcome.stoppedBy.message);
    await recordQuietly(actorUserId, connection, {
      status: "active",
      cursor: outcome.cursor,
      calendarId: outcome.calendarId,
      lastError: null,
      sealedRefreshToken: sealRotated(connection, deps, opened.rotatedToken),
      timeZone: zone === connection.timeZone ? null : zone,
      linksBefore: outcome.stoppedBy ? null : window.from,
    });
    return { state: outcome.stoppedBy ? "partial" : "synced", movedBack: outcome.movedBack };
  } catch (err) {
    if (needsReconnect(err)) return markReconnect(actorUserId, connection);
    await recordAttemptQuietly(
      actorUserId,
      connection,
      failureText(err),
      sealRotated(connection, deps, opened.rotatedToken),
    );
    throw err;
  }
}

async function openPort(
  connection: ConnectionForSync,
  deps: SyncDeps,
  zone: string,
): Promise<OpenedPort> {
  const secret = deps.cipher.open(connection.sealedRefreshToken, {
    userId: connection.userId,
    purpose: connection.provider,
  });
  if (connection.provider === "icloud") {
    const credentials = { appleId: connection.accountEmail, appPassword: secret };
    return {
      port: icloudCalendar(deps.fetch, credentials, zone, () => deps.now),
      rotatedToken: null,
    };
  }
  const client = deps.config.clients[connection.provider];
  if (!client) throw new OAuthError("rejected", "The calendar app is not set up");
  const grant = await refreshAccess(deps.fetch, connection.provider, client, secret);
  const rotatedToken =
    grant.refreshToken && grant.refreshToken !== secret ? grant.refreshToken : null;
  const port =
    connection.provider === "google"
      ? googleCalendar(deps.fetch, grant.accessToken)
      : microsoftCalendar(deps.fetch, grant.accessToken);
  return { port, rotatedToken };
}

function needsReconnect(err: unknown): boolean {
  if (err instanceof SealedValueError) return true;
  if (err instanceof OAuthError || err instanceof CalendarError) return err.kind === "rejected";
  return false;
}

/** Our own errors carry fixed text; any other may quote a provider or the database. */
function failureText(err: unknown): string {
  return err instanceof OAuthError || err instanceof CalendarError
    ? err.message
    : UNEXPECTED_FAILURE;
}

function sealRotated(
  connection: ConnectionForSync,
  deps: SyncDeps,
  rotatedToken: string | null,
): Buffer | null {
  if (!rotatedToken) return null;
  return deps.cipher.seal(rotatedToken, {
    userId: connection.userId,
    purpose: connection.provider,
  });
}

async function markReconnect(
  actorUserId: number,
  connection: ConnectionForSync,
): Promise<SyncResult> {
  await recordQuietly(actorUserId, connection, {
    status: "reconnect",
    cursor: connection.cursor,
    calendarId: connection.calendarId,
    lastError: RECONNECT_MESSAGE,
  });
  return { state: "reconnect" };
}

/** Never hides why the sync itself stopped: an attempt that cannot be noted is let go. */
async function recordAttemptQuietly(
  actorUserId: number,
  connection: ConnectionForSync,
  failure: string | null,
  sealedRefreshToken: Buffer | null = null,
): Promise<void> {
  await recordSyncAttempt(actorUserId, connection, { failure, sealedRefreshToken }).catch(
    () => undefined,
  );
}

/** A stale row version means another sync of the account finished first; its result stands. */
async function recordQuietly(
  actorUserId: number,
  connection: ConnectionForSync,
  result: Parameters<typeof recordSync>[2],
): Promise<void> {
  try {
    await recordSync(actorUserId, connection, result);
  } catch (err) {
    if (err instanceof AppError && err.code === "CONFLICT") return;
    throw err;
  }
}
