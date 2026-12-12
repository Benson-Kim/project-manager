import type { IcsWhen } from "../ics";
import { type FetchLike, OUTBOUND_TIMEOUT_MS } from "./oauth-client";

export const CALENDAR_NAME = "Modulus to-dos";
export const MAX_PAGES = 50;

/** Timed events carry UTC instants; the sync converts them to and from the person's wall clock. */
export type SyncWindow = { from: string; to: string };
export type OutboundEvent = { title: string; description: string; when: IcsWhen; out: boolean };
export type SavedEvent = { id: string; etag: string | null };
export type RemoteChange =
  | { id: string; removed: true }
  | { id: string; removed: false; etag: string | null; when: IcsWhen };
export type PullResult = { changes: RemoteChange[]; cursor: string };
export type BusyBlock = { start: string; end: string };

export interface CalendarPort {
  ensureCalendar(knownId: string | null): Promise<string>;
  pullChanges(calendarId: string, cursor: string | null, window: SyncWindow): Promise<PullResult>;
  saveEvent(
    calendarId: string,
    existing: SavedEvent | null,
    event: OutboundEvent,
  ): Promise<SavedEvent>;
  deleteEvent(calendarId: string, existing: SavedEvent): Promise<void>;
  busyBlocks(window: SyncWindow): Promise<BusyBlock[]>;
}

export type CalendarErrorKind =
  "rejected" | "unavailable" | "cursor-expired" | "changed-remotely" | "missing";

export class CalendarError extends Error {
  constructor(
    readonly kind: CalendarErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "CalendarError";
  }
}

export function errorFor(status: number): CalendarError {
  if (status === 404) return new CalendarError("missing", "The calendar item no longer exists.");
  if (status === 410)
    return new CalendarError("cursor-expired", "The calendar asked for a full read.");
  if (status === 412)
    return new CalendarError("changed-remotely", "The calendar item changed in the meantime.");
  if (status === 429 || status >= 500) {
    return new CalendarError("unavailable", "The calendar service is busy. Sync will try again.");
  }
  return new CalendarError("rejected", "The calendar service refused the request.");
}

export type CalendarRequest = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
};

export async function calendarFetch(
  fetchImpl: FetchLike,
  accessToken: string,
  url: string,
  request: CalendarRequest,
): Promise<Response> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    accept: "application/json",
    ...request.headers,
  };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: request.method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      redirect: "error",
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
  } catch {
    throw new CalendarError("unavailable", "The calendar service could not be reached.");
  }
  if (!response.ok) throw errorFor(response.status);
  return response;
}

export async function calendarJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CalendarError("unavailable", "The calendar service sent an unreadable answer.");
  }
}

export async function ignoreMissing(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    if (
      error instanceof CalendarError &&
      (error.kind === "missing" || error.kind === "cursor-expired")
    )
      return;
    throw error;
  }
}

export { nextDay } from "../ics";

export function utcInstant(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new CalendarError("unavailable", "The calendar sent an unreadable time.");
  return date.toISOString();
}
