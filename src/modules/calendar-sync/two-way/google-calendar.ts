import { z } from "zod";
import type { IcsWhen } from "../ics";
import {
  CALENDAR_NAME,
  CalendarError,
  type CalendarPort,
  type CalendarRequest,
  MAX_PAGES,
  type OutboundEvent,
  type RemoteChange,
  calendarFetch,
  calendarJson,
  ignoreMissing,
  nextDay,
  utcInstant,
} from "./calendar-port";
import type { FetchLike } from "./oauth-client";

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
const busySchema = z.object({
  calendars: z
    .record(
      z.string(),
      z.object({ busy: z.array(z.object({ start: z.string(), end: z.string() })).default([]) }),
    )
    .default({}),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new CalendarError("unavailable", "The calendar sent an unexpected answer.");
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
  return { summary: event.title, description: event.description, transparency: "opaque", ...range };
}

export function googleCalendar(fetchImpl: FetchLike, accessToken: string): CalendarPort {
  const call = (path: string, request: CalendarRequest) =>
    calendarFetch(fetchImpl, accessToken, `${API}${path}`, request);
  const calendarPath = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}`;

  return {
    async ensureCalendar(knownId) {
      if (knownId) {
        try {
          await call(calendarPath(knownId), { method: "GET" });
          return knownId;
        } catch (error) {
          if (!(error instanceof CalendarError && error.kind === "missing")) throw error;
        }
      }
      const created = await call("/calendars", {
        method: "POST",
        body: { summary: CALENDAR_NAME },
      });
      return parse(calendarSchema, await calendarJson(created)).id;
    },

    async pullChanges(calendarId, cursor) {
      const changes: RemoteChange[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({ showDeleted: "true", maxResults: "250" });
        if (cursor) query.set("syncToken", cursor);
        if (pageToken) query.set("pageToken", pageToken);
        const response = await call(`${calendarPath(calendarId)}/events?${query}`, {
          method: "GET",
        });
        const body = parse(pageSchema, await calendarJson(response));
        for (const item of body.items) {
          const when = item.status === "cancelled" ? null : whenOf(item);
          changes.push(
            when
              ? { id: item.id, removed: false, etag: item.etag ?? null, when }
              : { id: item.id, removed: true },
          );
        }
        if (body.nextSyncToken) return { changes, cursor: body.nextSyncToken };
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
      }
      throw new CalendarError("unavailable", "The calendar sent more changes than one sync reads.");
    },

    async saveEvent(calendarId, existing, event) {
      const response = existing
        ? await call(`${calendarPath(calendarId)}/events/${encodeURIComponent(existing.id)}`, {
            method: "PUT",
            body: eventBody(event),
            headers: existing.etag ? { "if-match": existing.etag } : undefined,
          })
        : await call(`${calendarPath(calendarId)}/events`, {
            method: "POST",
            body: eventBody(event),
          });
      const saved = parse(eventSchema, await calendarJson(response));
      return { id: saved.id, etag: saved.etag ?? null };
    },

    async deleteEvent(calendarId, existing) {
      await ignoreMissing(
        call(`${calendarPath(calendarId)}/events/${encodeURIComponent(existing.id)}`, {
          method: "DELETE",
          headers: existing.etag ? { "if-match": existing.etag } : undefined,
        }),
      );
    },

    async busyBlocks(window) {
      const response = await call("/freeBusy", {
        method: "POST",
        body: {
          timeMin: `${window.from}T00:00:00Z`,
          timeMax: `${nextDay(window.to)}T00:00:00Z`,
          items: [{ id: "primary" }],
        },
      });
      const body = parse(busySchema, await calendarJson(response));
      return (body.calendars.primary?.busy ?? []).map((block) => ({
        start: utcInstant(block.start),
        end: utcInstant(block.end),
      }));
    },
  };
}
