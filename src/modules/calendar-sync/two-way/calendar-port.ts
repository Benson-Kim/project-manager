import { z } from "zod";
import type { IcsWhen } from "../ics";
import { FAULT_DETAIL, type ProviderFault, retryAfterMs } from "./fault";
import { type FetchLike, OUTBOUND_TIMEOUT_MS } from "./oauth-client";
import type { Pace } from "./pacing";

export const CALENDAR_NAME = "Modulus to-dos";
export const MAX_PAGES = 50;

/** Timed events carry UTC instants; the sync converts them to and from the person's wall clock. */
export type SyncWindow = { from: string; to: string };
export type OutboundEvent = { title: string; description: string; when: IcsWhen };
export type SavedEvent = { id: string; etag: string | null };
export type RemoteChange =
  | { id: string; removed: true }
  | { id: string; removed: false; etag: string | null; when: IcsWhen };
/** `full`: the read listed what is there rather than what changed, so it names no deletion. */
export type PullResult = { changes: RemoteChange[]; cursor: string; full: boolean };
/** The app's own name for a new event; `mayExist` when an earlier run may have made it already. */
export type NewEventId = { key: string; mayExist: boolean };

export interface CalendarPort {
  ensureCalendar(knownId: string | null): Promise<string>;
  pullChanges(calendarId: string, cursor: string | null, window: SyncWindow): Promise<PullResult>;
  /** One event by its id: how it is now, removed, or null when it is there but cannot be read. */
  readEvent(calendarId: string, eventId: string): Promise<RemoteChange | null>;
  /** Makes the event, or brings the one already made under the same key up to date. */
  createEvent(calendarId: string, event: OutboundEvent, id: NewEventId): Promise<SavedEvent>;
  updateEvent(calendarId: string, existing: SavedEvent, event: OutboundEvent): Promise<SavedEvent>;
  deleteEvent(calendarId: string, existing: SavedEvent): Promise<void>;
}

/** `item` is about the one thing asked for; the other faults are about the account or the service. */
export type CalendarErrorKind =
  ProviderFault | "item" | "cursor-expired" | "changed-remotely" | "missing" | "exists";

export class CalendarError extends Error {
  /** The HTTP status, when the provider answered at all. */
  readonly status?: number;
  readonly retryAfterMs?: number;
  /** The provider's reason word, never its sentence: that can name the person. */
  readonly reason?: string;

  constructor(
    readonly kind: CalendarErrorKind,
    message: string,
    answer: { status?: number; retryAfterMs?: number; reason?: string } = {},
  ) {
    super(message);
    this.name = "CalendarError";
    this.status = answer.status;
    this.retryAfterMs = answer.retryAfterMs;
    this.reason = answer.reason;
  }
}

const STATUS_KINDS: Readonly<Partial<Record<number, CalendarErrorKind>>> = {
  401: "signin",
  404: "missing",
  409: "exists",
  410: "cursor-expired",
  412: "changed-remotely",
  423: "busy",
  429: "busy",
  503: "busy",
  507: "full",
  509: "busy",
};

/** What Google names in a 403; a reason not listed is about the one item asked for. */
const FORBIDDEN_REASONS: ReadonlyMap<string, CalendarErrorKind> = new Map<
  string,
  CalendarErrorKind
>([
  ["rateLimitExceeded", "busy"],
  ["userRateLimitExceeded", "busy"],
  ["quotaExceeded", "busy"],
  ["dailyLimitExceeded", "busy"],
  ["insufficientPermissions", "signin"],
  ["accessNotConfigured", "setup"],
  ["domainPolicy", "refused"],
  ["notACalendarUser", "refused"],
]);

const ITEM_DETAIL: Readonly<Record<Exclude<CalendarErrorKind, ProviderFault>, string>> = {
  item: "The calendar service refused the request.",
  "cursor-expired": "The calendar asked for a full read.",
  "changed-remotely": "The calendar item changed in the meantime.",
  missing: "The calendar item no longer exists.",
  exists: "The calendar item already exists.",
};

const isFault = (kind: CalendarErrorKind): kind is ProviderFault => kind in FAULT_DETAIL;

export const calendarError = (
  kind: CalendarErrorKind,
  answer: { status?: number; retryAfterMs?: number; reason?: string } = {},
) => new CalendarError(kind, isFault(kind) ? FAULT_DETAIL[kind] : ITEM_DETAIL[kind], answer);

type Refusal = { reason?: string; challenge?: string | null; retryAfterMs?: number };

function kindOf(status: number, { reason, challenge }: Refusal): CalendarErrorKind {
  if (status === 403) {
    if (challenge?.includes("insufficient_claims")) return "signin";
    return FORBIDDEN_REASONS.get(reason ?? "") ?? "item";
  }
  return STATUS_KINDS[status] ?? (status >= 500 ? "unreachable" : "item");
}

export function errorFor(status: number, refusal: Refusal = {}): CalendarError {
  return calendarError(kindOf(status, refusal), {
    status,
    retryAfterMs: refusal.retryAfterMs,
    reason: refusal.reason,
  });
}

export type CalendarRequest = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  /** Asking twice could make two: never ask again within the run. */
  once?: boolean;
};

const refusalSchema = z.object({
  error: z.object({ errors: z.array(z.object({ reason: z.string() })).min(1) }),
});

/** Only the reason word is read: the rest of a provider's answer can name the person. */
async function refusalReason(response: Response): Promise<string | undefined> {
  const parsed = refusalSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.error.errors[0].reason : undefined;
}

export async function calendarFetch(
  fetchImpl: FetchLike,
  accessToken: string,
  url: string,
  request: CalendarRequest,
  pace: Pace,
): Promise<Response> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${accessToken}`,
    accept: "application/json",
    ...request.headers,
  };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  for (let attempt = 0; ; attempt += 1) {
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
      throw calendarError("unreachable");
    }
    if (response.ok) return response;
    const error = errorFor(response.status, {
      reason: await refusalReason(response),
      challenge: response.headers.get("www-authenticate"),
      retryAfterMs: retryAfterMs(response.headers.get("retry-after")),
    });
    // A busy answer says the request was not done, so it is safe to ask again.
    const again =
      error.kind === "busy" && !request.once && (await pace.retry(attempt, error.retryAfterMs));
    if (!again) throw error;
  }
}

export async function calendarJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CalendarError("unreachable", "The calendar service sent an unreadable answer.");
  }
}

/** For one item, 410 means deleted; only a list answers it for a cursor. */
export const isGone = (error: CalendarError) =>
  error.kind === "missing" || error.kind === "cursor-expired";

export async function ignoreMissing(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CalendarError && isGone(error)) return;
    throw error;
  }
}

export function utcInstant(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new CalendarError("unreachable", "The calendar sent an unreadable time.");
  return date.toISOString();
}
