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

const GRAPH_ORIGIN = "https://graph.microsoft.com";
const API = `${GRAPH_ORIGIN}/v1.0`;
const UTC_ONLY = { prefer: 'outlook.timezone="UTC"' };

const timeSchema = z.object({ dateTime: z.string() });
const eventSchema = z.object({
  id: z.string().min(1),
  "@odata.etag": z.string().optional(),
  "@removed": z.looseObject({ reason: z.string().optional() }).optional(),
  isAllDay: z.boolean().optional(),
  showAs: z.string().optional(),
  start: timeSchema.optional(),
  end: timeSchema.optional(),
});
const pageSchema = z.object({
  value: z.array(eventSchema).default([]),
  "@odata.nextLink": z.string().optional(),
  "@odata.deltaLink": z.string().optional(),
});
const calendarSchema = z.object({ id: z.string().min(1) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new CalendarError("unavailable", "The calendar sent an unexpected answer.");
  return result.data;
}

export function graphLink(link: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new CalendarError("rejected", "The calendar sent a link that is not allowed.");
  }
  if (url.origin !== GRAPH_ORIGIN || url.username || url.password) {
    throw new CalendarError("rejected", "The calendar sent a link that is not allowed.");
  }
  return url.href;
}

const graphTime = (value: string) => utcInstant(value.endsWith("Z") ? value : `${value}Z`);

function whenOf(event: z.infer<typeof eventSchema>): IcsWhen | null {
  if (!event.start || !event.end) return null;
  if (event.isAllDay) return { kind: "day", day: event.start.dateTime.slice(0, 10) };
  return {
    kind: "time",
    start: graphTime(event.start.dateTime),
    end: graphTime(event.end.dateTime),
  };
}

function eventBody(event: OutboundEvent) {
  const day = event.when.kind === "day" ? event.when.day : null;
  const at = (value: string) => ({ dateTime: utcInstant(value).slice(0, 19), timeZone: "UTC" });
  return {
    subject: event.title,
    body: { contentType: "text", content: event.description },
    isAllDay: day !== null,
    isReminderOn: false,
    showAs: event.out ? "oof" : "busy",
    start: day
      ? { dateTime: `${day}T00:00:00`, timeZone: "UTC" }
      : at((event.when as { start: string }).start),
    end: day
      ? { dateTime: `${nextDay(day)}T00:00:00`, timeZone: "UTC" }
      : at((event.when as { end: string }).end),
  };
}

export function microsoftCalendar(fetchImpl: FetchLike, accessToken: string): CalendarPort {
  const call = (url: string, request: CalendarRequest) =>
    calendarFetch(fetchImpl, accessToken, url, request);

  async function readPages(firstUrl: string, onPage: (page: z.infer<typeof pageSchema>) => void) {
    let url = firstUrl;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = parse(
        pageSchema,
        await calendarJson(await call(url, { method: "GET", headers: UTC_ONLY })),
      );
      onPage(body);
      if (body["@odata.deltaLink"]) return graphLink(body["@odata.deltaLink"]);
      if (!body["@odata.nextLink"]) return null;
      url = graphLink(body["@odata.nextLink"]);
    }
    throw new CalendarError("unavailable", "The calendar sent more changes than one sync reads.");
  }

  return {
    async ensureCalendar(knownId) {
      if (knownId) {
        try {
          await call(`${API}/me/calendars/${encodeURIComponent(knownId)}`, { method: "GET" });
          return knownId;
        } catch (error) {
          if (!(error instanceof CalendarError && error.kind === "missing")) throw error;
        }
      }
      const created = await call(`${API}/me/calendars`, {
        method: "POST",
        body: { name: CALENDAR_NAME },
      });
      return parse(calendarSchema, await calendarJson(created)).id;
    },

    async pullChanges(calendarId, cursor, window) {
      const separator = cursor?.indexOf("|") ?? -1;
      const sameWindow =
        cursor !== null && separator > 0 && cursor.slice(0, separator) === window.from;
      const query = new URLSearchParams({
        startDateTime: `${window.from}T00:00:00Z`,
        endDateTime: `${nextDay(window.to)}T00:00:00Z`,
      });
      const first = sameWindow
        ? graphLink(cursor.slice(separator + 1))
        : `${API}/me/calendars/${encodeURIComponent(calendarId)}/calendarView/delta?${query}`;
      const changes: RemoteChange[] = [];
      const deltaLink = await readPages(first, (page) => {
        for (const item of page.value) {
          const when = item["@removed"] === undefined ? whenOf(item) : null;
          changes.push(
            when
              ? { id: item.id, removed: false, etag: item["@odata.etag"] ?? null, when }
              : { id: item.id, removed: true },
          );
        }
      });
      if (!deltaLink)
        throw new CalendarError("unavailable", "The calendar did not finish its list of changes.");
      return { changes, cursor: `${window.from}|${deltaLink}` };
    },

    async saveEvent(calendarId, existing, event) {
      const response = existing
        ? await call(`${API}/me/events/${encodeURIComponent(existing.id)}`, {
            method: "PATCH",
            body: eventBody(event),
            headers: existing.etag ? { "if-match": existing.etag } : undefined,
          })
        : await call(`${API}/me/calendars/${encodeURIComponent(calendarId)}/events`, {
            method: "POST",
            body: eventBody(event),
          });
      const saved = parse(eventSchema, await calendarJson(response));
      return { id: saved.id, etag: saved["@odata.etag"] ?? null };
    },

    async deleteEvent(_calendarId, existing) {
      await ignoreMissing(
        call(`${API}/me/events/${encodeURIComponent(existing.id)}`, {
          method: "DELETE",
          headers: existing.etag ? { "if-match": existing.etag } : undefined,
        }),
      );
    },

    async busyBlocks(window) {
      const query = new URLSearchParams({
        startDateTime: `${window.from}T00:00:00Z`,
        endDateTime: `${nextDay(window.to)}T00:00:00Z`,
        $select: "start,end,showAs,isAllDay",
        $top: "200",
      });
      const blocks: { start: string; end: string }[] = [];
      await readPages(`${API}/me/calendar/calendarView?${query}`, (page) => {
        for (const item of page.value) {
          if (item.showAs === "free" || !item.start || !item.end) continue;
          blocks.push({ start: graphTime(item.start.dateTime), end: graphTime(item.end.dateTime) });
        }
      });
      return blocks;
    },
  };
}
