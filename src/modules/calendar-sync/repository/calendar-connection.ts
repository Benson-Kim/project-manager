import { z } from "zod";
import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { isValidTimeZone } from "@/lib/local-time";
import type { EventLink } from "../two-way/sync-plan";
import type { IcsWhen } from "../ics";
import { SYNC_ERROR_KINDS, type SyncErrorKind } from "../two-way/fault";
import type { LinkChange } from "../two-way/sync-run";
import { CALENDAR_PROVIDERS, type CalendarProvider } from "../two-way/sync-config";

/** `disconnected` rows are kept for their links and never reach the app. */
const STATUSES = ["active", "error", "reconnect"] as const;
export type ConnectionStatus = (typeof STATUSES)[number];

const wallClockOf = (value: Date | null) => value?.toISOString().slice(0, 19) ?? null;

const summarySchema = z
  .object({
    CalendarConnectionId: z.number().int(),
    Provider: z.enum(CALENDAR_PROVIDERS),
    AccountEmail: z.string(),
    TimeZone: z.string(),
    LastSyncUtc: z.date().nullable(),
    Status: z.enum(STATUSES),
    LastErrorKind: z.enum(SYNC_ERROR_KINDS).nullable(),
    CreatedAtUtc: z.date(),
  })
  .transform((r) => ({
    calendarConnectionId: r.CalendarConnectionId,
    provider: r.Provider,
    accountEmail: r.AccountEmail,
    timeZone: r.TimeZone,
    lastSync: r.LastSyncUtc?.toISOString() ?? null,
    status: r.Status,
    lastErrorKind: r.LastErrorKind,
    createdAt: r.CreatedAtUtc.toISOString(),
  }));
export type CalendarConnectionSummary = z.output<typeof summarySchema>;

const forSyncSchema = z
  .object({
    CalendarConnectionId: z.number().int(),
    UserId: z.number().int(),
    Provider: z.enum(CALENDAR_PROVIDERS),
    AccountEmail: z.string(),
    EncryptedRefreshToken: z.instanceof(Buffer),
    CalendarId: z.string().nullable(),
    TimeZone: z.string(),
    SyncToken: z.string().nullable(),
    Status: z.enum(STATUSES),
    RowVer: z.instanceof(Buffer),
    ClientIdHash: z.string().nullable(),
  })
  .transform((r) => ({
    calendarConnectionId: r.CalendarConnectionId,
    userId: r.UserId,
    provider: r.Provider,
    accountEmail: r.AccountEmail,
    sealedRefreshToken: r.EncryptedRefreshToken,
    calendarId: r.CalendarId,
    timeZone: r.TimeZone,
    cursor: r.SyncToken,
    status: r.Status,
    rowVer: r.RowVer,
    clientIdHash: r.ClientIdHash,
  }));
export type ConnectionForSync = z.output<typeof forSyncSchema>;

const linkSchema = z
  .object({
    TodoItemId: z.number().int(),
    OccursAt: z.date().nullable(),
    ExternalEventId: z.string(),
    ETag: z.string().nullable(),
    PushedHash: z.string(),
    OverdueDay: z.date().nullable(),
    OverdueStart: z.date().nullable(),
    OverdueEnd: z.date().nullable(),
  })
  .transform((r): EventLink => ({
    todoItemId: r.TodoItemId,
    occursAt: wallClockOf(r.OccursAt),
    externalEventId: r.ExternalEventId,
    etag: r.ETag,
    pushedHash: r.PushedHash,
    overdue: overdueWhen(r),
  }));

function checkedZone(timeZone: string): string {
  if (!isValidTimeZone(timeZone))
    throw new AppError("VALIDATION", "The time zone is not recognised.");
  return timeZone;
}

export async function listMyCalendarConnections(
  actorUserId: number,
): Promise<CalendarConnectionSummary[]> {
  const rows = await execProc("usp_CalendarConnection_ListMine", { ActorUserId: actorUserId });
  return rows.map((row) => summarySchema.parse(row));
}

type AccountKey = { emailHash: string; subjectHash: string | null };

/** The app calendar this account already has here, connected or disconnected. */
export async function findAccountCalendar(
  actorUserId: number,
  account: AccountKey & { provider: CalendarProvider; accountEmail: string },
): Promise<string | null> {
  const [row] = await execProc("usp_CalendarConnection_FindCalendar", {
    ActorUserId: actorUserId,
    Provider: account.provider,
    AccountEmail: account.accountEmail,
    AccountEmailHash: account.emailHash,
    AccountSubjectHash: account.subjectHash,
  });
  return row ? z.object({ CalendarId: z.string().nullable() }).parse(row).CalendarId : null;
}

/** Stores a new or renewed connection; the same account keeps its calendar and links. */
export async function saveCalendarConnection(
  actorUserId: number,
  input: AccountKey & {
    provider: CalendarProvider;
    accountEmail: string;
    sealedRefreshToken: Buffer;
    clientIdHash: string | null;
    calendarId: string | null;
    timeZone: string;
    /** The account connected until now, whose hash takes its address's place if it is another. */
    replaced: { accountEmail: string; emailHash: string } | null;
  },
): Promise<CalendarConnectionSummary> {
  const [row] = await execProc("usp_CalendarConnection_Save", {
    ActorUserId: actorUserId,
    Provider: input.provider,
    AccountEmail: input.accountEmail,
    EncryptedRefreshToken: input.sealedRefreshToken,
    CalendarId: input.calendarId,
    TimeZone: checkedZone(input.timeZone),
    AccountEmailHash: input.emailHash,
    AccountSubjectHash: input.subjectHash,
    ClientIdHash: input.clientIdHash,
    OtherAccountEmail: input.replaced?.accountEmail ?? null,
    OtherAccountEmailHash: input.replaced?.emailHash ?? null,
  });
  return summarySchema.parse(row);
}

/** Drops the sign-in; `emailHash` then stands for the address. */
export async function deleteCalendarConnection(
  actorUserId: number,
  calendarConnectionId: number,
  emailHash: string | null,
): Promise<void> {
  await execProc("usp_CalendarConnection_Delete", {
    ActorUserId: actorUserId,
    CalendarConnectionId: calendarConnectionId,
    AccountEmailHash: emailHash,
  });
}

export async function getConnectionForSync(
  actorUserId: number,
  calendarConnectionId: number,
): Promise<ConnectionForSync> {
  const [row] = await execProc("usp_CalendarConnection_GetForSync", {
    ActorUserId: actorUserId,
    CalendarConnectionId: calendarConnectionId,
  });
  return forSyncSchema.parse(row);
}

/** Connections the server's background sync runs, without tokens. */
export async function listActiveConnections(
  limit = 500,
): Promise<{ calendarConnectionId: number; userId: number }[]> {
  const rows = await execProc<{ CalendarConnectionId: number; UserId: number }>(
    "usp_CalendarConnection_ListActive",
    { Limit: limit },
  );
  return rows.map((r) => ({ calendarConnectionId: r.CalendarConnectionId, userId: r.UserId }));
}

function overdueWhen(row: {
  OverdueDay: Date | null;
  OverdueStart: Date | null;
  OverdueEnd: Date | null;
}): IcsWhen | null {
  if (row.OverdueStart && row.OverdueEnd) {
    const minute = (value: Date) => value.toISOString().slice(0, 16);
    return { kind: "time", start: minute(row.OverdueStart), end: minute(row.OverdueEnd) };
  }
  return row.OverdueDay ? { kind: "day", day: row.OverdueDay.toISOString().slice(0, 10) } : null;
}

/** Every link of one connection; `overdue` is when an open one-off from before `windowFrom` is. */
export async function listEventLinks(
  actorUserId: number,
  calendarConnectionId: number,
  windowFrom: string,
): Promise<EventLink[]> {
  const rows = await execProc("usp_CalendarEventLink_List", {
    ActorUserId: actorUserId,
    CalendarConnectionId: calendarConnectionId,
    WindowFrom: windowFrom,
  });
  return rows.map((row) => linkSchema.parse(row));
}

export async function applyLinkChanges(
  actorUserId: number,
  calendarConnectionId: number,
  calendarId: string,
  changes: readonly LinkChange[],
): Promise<void> {
  if (changes.length === 0) return;
  await execProc("usp_CalendarEventLink_Apply", {
    ActorUserId: actorUserId,
    CalendarConnectionId: calendarConnectionId,
    Changes: JSON.stringify(changes),
    CalendarId: calendarId,
  });
}

/** Keeps the app calendar a sync just made, dropping the old one's links; answers the new row version. */
export async function setConnectionCalendar(
  actorUserId: number,
  connection: Pick<ConnectionForSync, "calendarConnectionId" | "rowVer">,
  calendarId: string,
): Promise<Buffer> {
  const [row] = await execProc("usp_CalendarConnection_SetCalendar", {
    ActorUserId: actorUserId,
    CalendarConnectionId: connection.calendarConnectionId,
    RowVer: connection.rowVer,
    CalendarId: calendarId,
  });
  return z.object({ RowVer: z.instanceof(Buffer) }).parse(row).RowVer;
}

/**
 * A sync that did not finish: moves the connection behind the others, keeping any rotated grant.
 * `failure` counts towards showing the connection as failing unless `counts` is false; null when the
 * release, not the sync, is why.
 */
export async function recordSyncAttempt(
  actorUserId: number,
  connection: Pick<ConnectionForSync, "calendarConnectionId" | "rowVer">,
  attempt: {
    failure: string | null;
    errorKind?: SyncErrorKind;
    sealedRefreshToken: Buffer | null;
    counts?: boolean;
  },
): Promise<void> {
  await execProc("usp_CalendarConnection_RecordAttempt", {
    ActorUserId: actorUserId,
    CalendarConnectionId: connection.calendarConnectionId,
    RowVer: connection.rowVer,
    EncryptedRefreshToken: attempt.sealedRefreshToken,
    LastError: attempt.failure,
    ...(attempt.errorKind ? { LastErrorKind: attempt.errorKind } : {}),
    ...(attempt.counts === false ? { Counts: false } : {}),
  });
}

/** The result of one sync; a stale rowVer means another sync of the account finished first. */
export async function recordSync(
  actorUserId: number,
  connection: Pick<ConnectionForSync, "calendarConnectionId" | "rowVer">,
  result: {
    status: ConnectionStatus;
    cursor: string | null;
    calendarId: string | null;
    lastError?: string | null;
    errorKind?: SyncErrorKind | null;
    sealedRefreshToken?: Buffer | null;
    timeZone?: string | null;
    /** Links of occurrences before this day are dropped: their events stay, as history. */
    linksBefore?: string | null;
  },
): Promise<void> {
  await execProc("usp_CalendarConnection_RecordSync", {
    ActorUserId: actorUserId,
    CalendarConnectionId: connection.calendarConnectionId,
    RowVer: connection.rowVer,
    SyncToken: result.cursor,
    Status: result.status,
    LastError: result.lastError ?? null,
    EncryptedRefreshToken: result.sealedRefreshToken ?? null,
    TimeZone: result.timeZone ? checkedZone(result.timeZone) : null,
    CalendarId: result.calendarId,
    LinksBefore: result.linksBefore ?? null,
    LastErrorKind: result.errorKind ?? null,
  });
}
