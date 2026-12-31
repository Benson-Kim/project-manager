import { AppError } from "@/lib/errors";
import { dayInZone, isValidTimeZone } from "@/lib/local-time";
import { messages } from "@/lib/messages";
import { calendarSyncFaults } from "@/lib/messages/calendar";
import { sealedElsewhere } from "./connection-reach";
import { failureReason } from "./failure-reason";
import { publicOrigin } from "./feed-origin";
import { holdOff, isHeld } from "./holds";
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
import { clientIdHash } from "./two-way/account-identity";
import { CalendarError, type CalendarPort } from "./two-way/calendar-port";
import type { ProviderFault, SyncErrorKind } from "./two-way/fault";
import { googleCalendar } from "./two-way/google-calendar";
import { icloudCalendar } from "./two-way/icloud-calendar";
import { microsoftCalendar } from "./two-way/microsoft-calendar";
import { type FetchLike, OAuthError, oauthError, refreshAccess } from "./two-way/oauth-client";
import { createPace, type Pace } from "./two-way/pacing";
import {
  type CalendarProvider,
  type CalendarSyncConfig,
  providerReady,
} from "./two-way/sync-config";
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

/** Why a sync got nowhere, or was cut short by something that does not pass with the next item. */
export type SyncFault = Exclude<ProviderFault, "signin">;

/** Changes that did not go through, and why. */
export type LeftOver = { why: "someRefused" | "someUnreached"; provider: CalendarProvider };

export type SyncResult =
  | { state: "synced" | "partial"; movedBack: EventKey[]; left?: LeftOver }
  | { state: "reconnect" | "not-set-up" | "elsewhere" }
  | { state: SyncFault; provider: CalendarProvider };

type OpenedPort = { port: CalendarPort; pace: Pace; rotatedToken: string | null };

/** What is stored about why a run did not go cleanly; `kind` is what the screen goes by. */
type SyncNote = { text: string; kind?: SyncErrorKind };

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
  if (isHeld(calendarConnectionId, deps.now)) {
    const note = faultNote("busy", connection.provider);
    await recordAttemptQuietly(actorUserId, connection, note, null, false);
    return { state: "busy", provider: connection.provider };
  }
  const zone =
    deps.reportedZone && isValidTimeZone(deps.reportedZone)
      ? deps.reportedZone
      : connection.timeZone;

  let opened: OpenedPort;
  try {
    opened = await openPort(connection, deps, zone);
  } catch (err) {
    if (sealedElsewhere(err, deps.config)) return { state: "elsewhere" };
    return stopped(actorUserId, connection, err, deps.now);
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
        // A calendar was found or made before any link is saved.
        saveLinks: (changes) =>
          applyLinkChanges(actorUserId, calendarConnectionId, connection.calendarId ?? "", changes),
      },
      calendarId: connection.calendarId,
      cursor: connection.cursor,
      links,
      wanted,
      timeZone: zone,
      window,
      pace: opened.pace,
      mover: createTodoMover({ actorUserId, timeZone: zone, wanted, now: deps.now }),
    });
    const stop = outcome.stoppedBy;
    const sealed = sealRotated(connection, deps, opened.rotatedToken);
    // The token was made moments ago, so a calendar that will not take it needs a new sign-in.
    if (stop?.kind === "signin") return markReconnect(actorUserId, connection, sealed);
    if (stop && !outcome.progressed)
      return await stopped(actorUserId, connection, stop, deps.now, sealed);
    holdOff(calendarConnectionId, stop, deps.now);
    // Unlike a busy or unreachable calendar, these do not pass with the next run.
    const lasting =
      stop?.kind === "setup" || stop?.kind === "refused" || stop?.kind === "full"
        ? stop.kind
        : null;
    const left = lasting ? null : leftOver(outcome, connection.provider);
    const kind = lasting ?? left?.why;
    const note = kind ? faultNote(kind, connection.provider) : null;
    await recordQuietly(actorUserId, connection, {
      status: "active",
      cursor: outcome.cursor,
      calendarId: outcome.calendarId,
      lastError: note?.text ?? null,
      errorKind: note?.kind ?? null,
      sealedRefreshToken: sealed,
      timeZone: zone === connection.timeZone ? null : zone,
      linksBefore: stop || outcome.unfinished ? null : window.from,
    });
    if (lasting) return { state: lasting, provider: connection.provider };
    return {
      state: stop || outcome.unfinished || outcome.contested || left ? "partial" : "synced",
      movedBack: outcome.movedBack,
      ...(left ? { left } : {}),
    };
  } catch (err) {
    return stopped(
      actorUserId,
      connection,
      err,
      deps.now,
      sealRotated(connection, deps, opened.rotatedToken),
    );
  }
}

/** An outage is named first, so it is never passed off as a refusal. */
function leftOver(
  { refused, unreached, stoppedBy }: Awaited<ReturnType<typeof runSync>>,
  provider: CalendarProvider,
): LeftOver | null {
  if (unreached > 0 || stoppedBy?.kind === "unreachable") return { why: "someUnreached", provider };
  return refused > 0 ? { why: "someRefused", provider } : null;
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
  const pace = createPace();
  if (connection.provider === "icloud") {
    const credentials = { appleId: connection.accountEmail, appPassword: secret };
    return {
      port: icloudCalendar(deps.fetch, credentials, zone, () => deps.now),
      pace,
      rotatedToken: null,
    };
  }
  const client = deps.config.clients[connection.provider];
  if (!client) throw oauthError("setup");
  // Another registration cannot use this token, and the token endpoint would not say why.
  if (connection.clientIdHash && connection.clientIdHash !== clientIdHash(client.clientId))
    throw oauthError("signin");
  const grant = await refreshAccess(deps.fetch, connection.provider, client, secret);
  const rotatedToken =
    grant.refreshToken && grant.refreshToken !== secret ? grant.refreshToken : null;
  const port =
    connection.provider === "google"
      ? googleCalendar(deps.fetch, grant.accessToken, { timeZone: zone, pace })
      : microsoftCalendar(deps.fetch, grant.accessToken, { pace });
  return { port, pace, rotatedToken };
}

/** The provider fault behind an error, or null when it is something else that went wrong. */
function faultOf(err: unknown): ProviderFault | null {
  if (err instanceof SealedValueError) return "signin";
  if (err instanceof OAuthError) return err.kind;
  if (!(err instanceof CalendarError)) return null;
  switch (err.kind) {
    // Outside a single item, a refusal is about the account; without a status it is our own data.
    case "item":
      return err.status === undefined ? null : "refused";
    // The calendar went while it was being read; the next run makes it again.
    case "missing":
      return "unreachable";
    case "cursor-expired":
    case "changed-remotely":
    case "exists":
      return null;
    default:
      return err.kind;
  }
}

const providerName = (provider: CalendarProvider) =>
  messages.calendarSync.twoWay.providers[provider];

function faultNote(kind: SyncFault | LeftOver["why"], provider: CalendarProvider): SyncNote {
  const text =
    kind === "unreachable"
      ? calendarSyncFaults.unreachable
      : calendarSyncFaults[kind](providerName(provider));
  return { kind, text };
}

/** Notes a run that got nothing done; only a refused sign-in asks the person to connect again. */
async function stopped(
  actorUserId: number,
  connection: ConnectionForSync,
  err: unknown,
  now: Date,
  sealedRefreshToken: Buffer | null = null,
): Promise<SyncResult> {
  const fault = faultOf(err);
  if (fault === "signin") return markReconnect(actorUserId, connection, sealedRefreshToken);
  holdOff(connection.calendarConnectionId, err, now);
  const note = fault === null ? { text: failureText(err) } : faultNote(fault, connection.provider);
  // A rate limit says nothing about the connection's health: it is noted, not counted against it.
  await recordAttemptQuietly(actorUserId, connection, note, sealedRefreshToken, fault !== "busy");
  if (fault === null) throw err;
  console.warn("[calendar-sync] sync stopped:", {
    calendarConnectionId: connection.calendarConnectionId,
    ...failureReason(err),
  });
  return { state: fault, provider: connection.provider };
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
  sealedRefreshToken: Buffer | null = null,
): Promise<SyncResult> {
  await recordQuietly(actorUserId, connection, {
    status: "reconnect",
    cursor: connection.cursor,
    calendarId: connection.calendarId,
    lastError: RECONNECT_MESSAGE,
    errorKind: "signin",
    ...(sealedRefreshToken ? { sealedRefreshToken } : {}),
  });
  return { state: "reconnect" };
}

/** Never hides why the sync itself stopped: an attempt that cannot be noted is let go. */
async function recordAttemptQuietly(
  actorUserId: number,
  connection: ConnectionForSync,
  note: SyncNote | null,
  sealedRefreshToken: Buffer | null = null,
  counts = true,
): Promise<void> {
  const attempt = {
    failure: note?.text ?? null,
    ...(note?.kind ? { errorKind: note.kind } : {}),
    sealedRefreshToken,
    ...(counts ? {} : { counts }),
  };
  await recordSyncAttempt(actorUserId, connection, attempt).catch(() => undefined);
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
