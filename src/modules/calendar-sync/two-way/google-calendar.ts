import { createHash } from "node:crypto";
import { z } from "zod";
import { type IcsWhen, nextDay } from "../ics";
import {
  CALENDAR_NAME,
  CalendarError,
  type CalendarPort,
  type CalendarRequest,
  MAX_PAGES,
  type OutboundEvent,
  type RemoteChange,
  type SavedEvent,
  calendarError,
  calendarFetch,
  calendarJson,
  ignoreMissing,
  isGone,
  utcInstant,
} from "./calendar-port";
import type { FetchLike } from "./oauth-client";
import { createPace, type Pace } from "./pacing";

const API = "https://www.googleapis.com/calendar/v3";

const timeSchema = z.object({ date: z.string().optional(), dateTime: z.string().optional() });
const eventSchema = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  etag: z.string().optional(),
  start: timeSchema.optional(),
  end: timeSchema.optional(),
});
const pageSchema = z.object({
  items: z.array(eventSchema).default([]),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});
const calendarSchema = z.object({ id: z.string().min(1) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new CalendarError("unreachable", "The calendar sent an unexpected answer.");
  return result.data;
}

function whenOf(event: z.infer<typeof eventSchema>): IcsWhen | null {
  if (event.start?.date) return { kind: "day", day: event.start.date };
  if (event.start?.dateTime && event.end?.dateTime) {
    return {
      kind: "time",
      start: utcInstant(event.start.dateTime),
      end: utcInstant(event.end.dateTime),
    };
  }
  return null;
}

function eventBody(event: OutboundEvent) {
  const range =
    event.when.kind === "day"
      ? { start: { date: event.when.day }, end: { date: nextDay(event.when.day) } }
      : { start: { dateTime: event.when.start }, end: { dateTime: event.when.end } };
  return {
    summary: event.title,
    description: event.description,
    status: "confirmed",
    transparency: "opaque",
    ...range,
  };
}

function changeOf(item: z.infer<typeof eventSchema>): RemoteChange {
  const when = item.status === "cancelled" ? null : whenOf(item);
  return when
    ? { id: item.id, removed: false, etag: item.etag ?? null, when }
    : { id: item.id, removed: true };
}

/** A second id of the app's own, for when the first can no longer be brought back. */
const spareKey = (key: string) => createHash("sha256").update(`spare:${key}`).digest("hex");

export function googleCalendar(
  fetchImpl: FetchLike,
  accessToken: string,
  { timeZone, pace = createPace() }: { timeZone?: string; pace?: Pace } = {},
): CalendarPort {
  const call = (path: string, request: CalendarRequest) =>
    calendarFetch(fetchImpl, accessToken, `${API}${path}`, request, pace);
  const calendarPath = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}`;
  const eventPath = (calendarId: string, eventId: string) =>
    `${calendarPath(calendarId)}/events/${encodeURIComponent(eventId)}`;

  async function write(
    method: "POST" | "PUT",
    path: string,
    body: Record<string, unknown>,
    etag: string | null = null,
  ) {
    const headers = etag ? { "if-match": etag } : undefined;
    const saved = parse(
      eventSchema,
      await calendarJson(await call(path, { method, body, headers })),
    );
    return { id: saved.id, etag: saved.etag ?? null, cancelled: saved.status === "cancelled" };
  }

  /** The event under this id, made or brought back; null when Google will give neither. */
  async function claim(
    calendarId: string,
    id: string,
    event: OutboundEvent,
  ): Promise<SavedEvent | null> {
    try {
      const made = await write("POST", `${calendarPath(calendarId)}/events`, {
        id,
        ...eventBody(event),
      });
      return { id: made.id, etag: made.etag };
    } catch (error) {
      if (!(error instanceof CalendarError) || error.kind !== "exists") throw error;
    }
    // Google never frees an id, so a deleted event's id is taken too: bring that event back.
    try {
      const revived = await write("PUT", eventPath(calendarId, id), eventBody(event));
      return revived.cancelled ? null : { id: revived.id, etag: revived.etag };
    } catch (error) {
      if (error instanceof CalendarError && isGone(error)) return null;
      throw error;
    }
  }

  return {
    async ensureCalendar(knownId) {
      if (knownId) {
        try {
          await call(calendarPath(knownId), { method: "GET" });
          return knownId;
        } catch (error) {
          // Gone, or out of this sign-in's reach. No other refusal may make a second calendar.
          const lost =
            error instanceof CalendarError &&
            (isGone(error) || (error.status === 403 && error.reason === "forbidden"));
          if (!lost) throw error;
        }
      }
      const created = await call("/calendars", {
        method: "POST",
        body: { summary: CALENDAR_NAME, timeZone },
        once: true,
      });
      return parse(calendarSchema, await calendarJson(created)).id;
    },

    async pullChanges(calendarId, cursor) {
      const changes: RemoteChange[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ showDeleted: "true", maxResults: "2500" });
        if (cursor) query.set("syncToken", cursor);
        if (pageToken) query.set("pageToken", pageToken);
        const response = await call(`${calendarPath(calendarId)}/events?${query}`, {
          method: "GET",
        });
        const body = parse(pageSchema, await calendarJson(response));
        changes.push(...body.items.map(changeOf));
        if (body.nextSyncToken)
          return { changes, cursor: body.nextSyncToken, full: cursor === null };
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
      }
      // Read afresh rather than be stuck behind a cursor whose changes no longer fit.
      throw new CalendarError(
        cursor === null ? "unreachable" : "cursor-expired",
        "The calendar sent more changes than one sync reads.",
      );
    },

    async readEvent(calendarId, eventId) {
      try {
        const response = await call(eventPath(calendarId, eventId), { method: "GET" });
        const item = parse(eventSchema, await calendarJson(response));
        return item.status === "cancelled" || whenOf(item) ? changeOf(item) : null;
      } catch (error) {
        if (error instanceof CalendarError && isGone(error)) return { id: eventId, removed: true };
        throw error;
      }
    },

    async createEvent(calendarId, event, { key }) {
      const saved =
        (await claim(calendarId, key, event)) ?? (await claim(calendarId, spareKey(key), event));
      if (saved) return saved;
      throw calendarError("item");
    },

    async updateEvent(calendarId, existing, event) {
      const { id, etag } = await write(
        "PUT",
        eventPath(calendarId, existing.id),
        eventBody(event),
        existing.etag,
      );
      return { id, etag };
    },

    async deleteEvent(calendarId, existing) {
      await ignoreMissing(
        call(eventPath(calendarId, existing.id), {
          method: "DELETE",
          headers: existing.etag ? { "if-match": existing.etag } : undefined,
        }),
      );
    },
  };
}
