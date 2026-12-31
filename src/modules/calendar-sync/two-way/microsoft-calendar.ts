import { z } from "zod";
import { type IcsWhen, nextDay } from "../ics";
import {
  CALENDAR_NAME,
  CalendarError,
  type CalendarErrorKind,
  type CalendarPort,
  type CalendarRequest,
  MAX_PAGES,
  type OutboundEvent,
  type RemoteChange,
  calendarFetch,
  calendarJson,
  ignoreMissing,
  isGone,
  utcInstant,
} from "./calendar-port";
import type { FetchLike } from "./oauth-client";
import { createPace, type Pace } from "./pacing";

const GRAPH_ORIGIN = "https://graph.microsoft.com";
const API = `${GRAPH_ORIGIN}/v1.0`;
/** Our own name for an event, kept on it: Graph gives every event an id of its own choosing. */
const EVENT_KEY = "String {7c0f1e0a-5f0c-4b0e-9d3a-2f5a8f6b1c47} Name ModulusEventKey";
const UTC_ONLY = { prefer: 'outlook.timezone="UTC"' };

const timeSchema = z.object({ dateTime: z.string() });
const eventSchema = z.object({
  id: z.string().min(1),
  "@odata.etag": z.string().optional(),
  "@removed": z.looseObject({ reason: z.string().optional() }).optional(),
  isAllDay: z.boolean().optional(),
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
    throw new CalendarError("unreachable", "The calendar sent an unexpected answer.");
  return result.data;
}

export function graphLink(link: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new CalendarError("unreachable", "The calendar sent a link that is not allowed.");
  }
  if (url.origin !== GRAPH_ORIGIN || url.username || url.password) {
    throw new CalendarError("unreachable", "The calendar sent a link that is not allowed.");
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
    showAs: "busy",
    start: day
      ? { dateTime: `${day}T00:00:00`, timeZone: "UTC" }
      : at((event.when as { start: string }).start),
    end: day
      ? { dateTime: `${nextDay(day)}T00:00:00`, timeZone: "UTC" }
      : at((event.when as { end: string }).end),
  };
}

function changeOf(item: z.infer<typeof eventSchema>): RemoteChange {
  const when = item["@removed"] === undefined ? whenOf(item) : null;
  return when
    ? { id: item.id, removed: false, etag: item["@odata.etag"] ?? null, when }
    : { id: item.id, removed: true };
}

export function microsoftCalendar(
  fetchImpl: FetchLike,
  accessToken: string,
  { pace = createPace() }: { pace?: Pace } = {},
): CalendarPort {
  const call = (url: string, request: CalendarRequest) =>
    calendarFetch(fetchImpl, accessToken, url, request, pace);

  async function saved(url: string, request: CalendarRequest) {
    const event = parse(eventSchema, await calendarJson(await call(url, request)));
    return { id: event.id, etag: event["@odata.etag"] ?? null };
  }

  const update = (eventId: string, etag: string | null, event: OutboundEvent) =>
    saved(`${API}/me/events/${encodeURIComponent(eventId)}`, {
      method: "PATCH",
      body: eventBody(event),
      headers: etag ? { "if-match": etag } : undefined,
    });

  async function madeEarlier(calendarId: string, key: string): Promise<string | null> {
    const query = new URLSearchParams({
      $filter: `singleValueExtendedProperties/Any(ep: ep/id eq '${EVENT_KEY}' and ep/value eq '${key}')`,
      $top: "1",
    });
    const url = `${API}/me/calendars/${encodeURIComponent(calendarId)}/events?${query}`;
    const page = parse(pageSchema, await calendarJson(await call(url, { method: "GET" })));
    return page.value[0]?.id ?? null;
  }

  async function readPages(
    firstUrl: string,
    onPage: (page: z.infer<typeof pageSchema>) => void,
    overflow: CalendarErrorKind = "unreachable",
  ) {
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
    throw new CalendarError(overflow, "The calendar sent more changes than one sync reads.");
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
        once: true,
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
      // Read afresh rather than be stuck behind a cursor whose changes no longer fit.
      const deltaLink = await readPages(
        first,
        (page) => {
          changes.push(...page.value.map(changeOf));
        },
        sameWindow ? "cursor-expired" : "unreachable",
      );
      if (!deltaLink)
        throw new CalendarError("unreachable", "The calendar did not finish its list of changes.");
      return { changes, cursor: `${window.from}|${deltaLink}`, full: !sameWindow };
    },

    async readEvent(_calendarId, eventId) {
      const url = `${API}/me/events/${encodeURIComponent(eventId)}`;
      try {
        const response = await call(url, { method: "GET", headers: UTC_ONLY });
        const item = parse(eventSchema, await calendarJson(response));
        return whenOf(item) ? changeOf(item) : null;
      } catch (error) {
        if (error instanceof CalendarError && isGone(error)) return { id: eventId, removed: true };
        throw error;
      }
    },

    async createEvent(calendarId, event, { key, mayExist }) {
      const earlier = mayExist ? await madeEarlier(calendarId, key) : null;
      if (earlier) return update(earlier, null, event);
      return saved(`${API}/me/calendars/${encodeURIComponent(calendarId)}/events`, {
        method: "POST",
        once: true,
        body: {
          ...eventBody(event),
          singleValueExtendedProperties: [{ id: EVENT_KEY, value: key }],
        },
      });
    },

    updateEvent: (_calendarId, existing, event) => update(existing.id, existing.etag, event),

    async deleteEvent(_calendarId, existing) {
      await ignoreMissing(
        call(`${API}/me/events/${encodeURIComponent(existing.id)}`, {
          method: "DELETE",
          headers: existing.etag ? { "if-match": existing.etag } : undefined,
        }),
      );
    },
  };
}
