import { randomUUID } from "node:crypto";

import { compactDay, escapeText, foldLine, type IcsWhen, nextDay, utcStamp } from "../ics";
import {
  CALENDAR_NAME,
  type CalendarPort,
  CalendarError,
  type CalendarErrorKind,
  calendarError,
  errorFor,
  ignoreMissing,
  isGone,
  MAX_PAGES,
  type OutboundEvent,
  type PullResult,
  type RemoteChange,
  type SavedEvent,
} from "./calendar-port";
import { retryAfterMs } from "./fault";
import { type FetchLike, OUTBOUND_TIMEOUT_MS } from "./oauth-client";
import { knownTimeZone, wallToInstant } from "./wall-clock";

export const ICLOUD_ORIGIN = "https://caldav.icloud.com";
export const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';

export type IcloudCredentials = { appleId: string; appPassword: string };

const outside = (kind: CalendarErrorKind = "unreachable") =>
  new CalendarError(kind, "The calendar pointed outside iCloud.");

/** Only https on an icloud.com host, on the default port, with no user info. */
export function icloudUrl(
  link: string,
  base: string = ICLOUD_ORIGIN,
  kind?: CalendarErrorKind,
): URL {
  let url: URL;
  try {
    url = new URL(link, base);
  } catch {
    throw outside(kind);
  }
  const host = url.hostname.toLowerCase();
  const icloud = host === "icloud.com" || host.endsWith(".icloud.com");
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || !icloud)
    throw outside(kind);
  url.hash = "";
  return url;
}

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function decodeXml(text: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text);
  if (cdata) return cdata[1];
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function elements(xml: string, name: string): string[] {
  const pattern = new RegExp(
    `<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}\\s*>)`,
    "gi",
  );
  return [...xml.matchAll(pattern)].map((match) => match[1] ?? "");
}

const first = (xml: string, name: string) => elements(xml, name)[0] ?? null;

function hrefIn(xml: string, container: string): string | null {
  const inner = first(xml, container);
  const href = inner === null ? null : first(inner, "href");
  return href === null ? null : decodeXml(href).trim();
}

type Line = { params: string; value: string };

function icsLine(block: string, name: string): Line | null {
  const match = new RegExp(`^${name}((?:;[^:\\r\\n]*)?):(.*)$`, "im").exec(block);
  return match ? { params: match[1].toUpperCase(), value: match[2].trim() } : null;
}

function vevents(calendarData: string): string[] {
  const unfolded = calendarData.replace(/\r?\n[ \t]/g, "");
  return [...unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)].map((match) => match[1]);
}

const isoDay = (compact: string) =>
  `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;

function instantOf(line: Line, timeZone: string): string | null {
  const match = /^(\d{8})T(\d{2})(\d{2})\d{2}(Z?)$/.exec(line.value);
  if (!match) return null;
  const wall = `${isoDay(match[1])}T${match[2]}:${match[3]}`;
  if (match[4] === "Z") return `${wall}:00.000Z`;
  const named = /TZID="?([^";:]+)"?/.exec(line.params)?.[1];
  const zone = named === undefined ? timeZone : knownTimeZone(named);
  if (!zone) return null;
  try {
    return wallToInstant(wall, zone);
  } catch (error) {
    if (error instanceof CalendarError) return null;
    throw error;
  }
}

function whenOf(event: string, timeZone: string): IcsWhen | null {
  const start = icsLine(event, "DTSTART");
  if (!start) return null;
  if (/^\d{8}$/.test(start.value)) return { kind: "day", day: isoDay(start.value) };
  const end = icsLine(event, "DTEND");
  const startAt = instantOf(start, timeZone);
  const endAt = end ? instantOf(end, timeZone) : null;
  return startAt && endAt ? { kind: "time", start: startAt, end: endAt } : null;
}

/** When the event itself is, leaving out single changed dates of a repeating one. */
function mainWhen(calendarData: string, timeZone: string): IcsWhen | null {
  const event = vevents(calendarData).find((block) => !icsLine(block, "RECURRENCE-ID"));
  return event ? whenOf(event, timeZone) : null;
}

const compactUtc = (instant: string) => utcStamp(new Date(instant));

function eventBody(uid: string, event: OutboundEvent, now: Date): string {
  const when =
    event.when.kind === "day"
      ? [
          `DTSTART;VALUE=DATE:${compactDay(event.when.day)}`,
          `DTEND;VALUE=DATE:${compactDay(nextDay(event.when.day))}`,
        ]
      : [`DTSTART:${compactUtc(event.when.start)}`, `DTEND:${compactUtc(event.when.end)}`];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Modulus//To-dos//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${utcStamp(now)}`,
    ...when,
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText(event.description)}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

type DavRequest = {
  method: "GET" | "PROPFIND" | "REPORT" | "MKCALENDAR" | "PUT" | "DELETE";
  url: URL;
  depth?: "0" | "1";
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
};

type DavAnswer = { response: Response; url: URL; text: string };

export function icloudCalendar(
  fetchImpl: FetchLike,
  credentials: IcloudCredentials,
  timeZone: string,
  now: () => Date = () => new Date(),
): CalendarPort {
  const authorization = `Basic ${Buffer.from(`${credentials.appleId}:${credentials.appPassword}`).toString("base64")}`;
  let home: Promise<URL> | null = null;

  async function dav(request: DavRequest): Promise<DavAnswer> {
    let url = request.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const headers: Record<string, string> = { authorization, ...request.headers };
      if (request.depth) headers.depth = request.depth;
      if (request.body !== undefined)
        headers["content-type"] = request.contentType ?? "application/xml; charset=utf-8";
      let response: Response;
      try {
        response = await fetchImpl(url.href, {
          method: request.method,
          headers,
          body: request.body,
          redirect: "manual",
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
        });
      } catch {
        throw calendarError("unreachable");
      }
      if (REDIRECTS.has(response.status)) {
        url = icloudUrl(response.headers.get("location") ?? "", url.href);
        continue;
      }
      const text = await response.text().catch(() => "");
      if (!response.ok) {
        if (/valid-sync-token/i.test(text))
          throw new CalendarError("cursor-expired", "iCloud asked for a full read.");
        // CalDAV answers 409 when the calendar an event goes into is not there.
        throw errorFor(response.status === 409 ? 404 : response.status, {
          retryAfterMs: retryAfterMs(response.headers.get("retry-after")),
        });
      }
      return { response, url, text };
    }
    throw new CalendarError("unreachable", "iCloud redirected too many times.");
  }

  async function findHome(): Promise<URL> {
    const root = await dav({
      method: "PROPFIND",
      url: icloudUrl("/"),
      depth: "0",
      body: `<d:propfind ${NS}><d:prop><d:current-user-principal/></d:prop></d:propfind>`,
    });
    const principalHref = hrefIn(root.text, "current-user-principal");
    if (!principalHref)
      throw new CalendarError("unreachable", "iCloud did not name the account's calendars.");
    const principal = await dav({
      method: "PROPFIND",
      url: icloudUrl(principalHref, root.url.href),
      depth: "0",
      body: `<d:propfind ${NS}><d:prop><c:calendar-home-set/></d:prop></d:propfind>`,
    });
    const homeHref = hrefIn(principal.text, "calendar-home-set");
    if (!homeHref)
      throw new CalendarError("unreachable", "iCloud did not name the account's calendars.");
    return icloudUrl(homeHref, principal.url.href);
  }

  const calendarHome = () =>
    (home ??= findHome().catch((error: unknown) => {
      home = null;
      throw error;
    }));

  function within(calendarId: string, link: string): URL {
    const calendar = icloudUrl(calendarId);
    const url = icloudUrl(link, calendar.href, "item");
    if (url.origin !== calendar.origin || !url.pathname.startsWith(calendar.pathname))
      throw outside("item");
    return url;
  }

  async function put(url: URL, event: OutboundEvent, condition: Record<string, string>) {
    const uid = (url.pathname.split("/").pop() ?? "").replace(/\.ics$/i, "");
    const answer = await dav({
      method: "PUT",
      url,
      body: eventBody(uid, event, now()),
      contentType: "text/calendar; charset=utf-8",
      headers: condition,
    });
    return { id: url.href, etag: answer.response.headers.get("etag") };
  }

  return {
    async ensureCalendar(knownId) {
      if (knownId) {
        try {
          await dav({
            method: "PROPFIND",
            url: icloudUrl(knownId),
            depth: "0",
            body: `<d:propfind ${NS}><d:prop><d:resourcetype/></d:prop></d:propfind>`,
          });
          return icloudUrl(knownId).href;
        } catch (error) {
          if (!(error instanceof CalendarError && error.kind === "missing")) throw error;
        }
      }
      const url = icloudUrl(`${randomUUID()}/`, (await calendarHome()).href);
      await dav({
        method: "MKCALENDAR",
        url,
        body: `<c:mkcalendar ${NS}><d:set><d:prop><d:displayname>${escapeXml(CALENDAR_NAME)}</d:displayname><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`,
      });
      return url.href;
    },

    async pullChanges(calendarId, cursor): Promise<PullResult> {
      const calendar = icloudUrl(calendarId);
      const changes: RemoteChange[] = [];
      let token = cursor ?? "";
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const answer = await dav({
          method: "REPORT",
          url: calendar,
          depth: "0",
          body: `<d:sync-collection ${NS}><d:sync-token>${escapeXml(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/><c:calendar-data/></d:prop></d:sync-collection>`,
        });
        let truncated = false;
        for (const entry of elements(answer.text, "response")) {
          const href = first(entry, "href");
          if (href === null) continue;
          const url = icloudUrl(decodeXml(href).trim(), answer.url.href);
          const status = elements(entry, "status").join(" ");
          if (url.pathname === calendar.pathname) {
            truncated ||= /\b507\b/.test(status);
            continue;
          }
          if (!url.pathname.startsWith(calendar.pathname)) throw outside();
          if (first(entry, "propstat") === null && /\b404\b/.test(status)) {
            changes.push({ id: url.href, removed: true });
            continue;
          }
          const data = first(entry, "calendar-data");
          const when = data === null ? null : mainWhen(decodeXml(data), timeZone);
          if (when)
            changes.push({
              id: url.href,
              removed: false,
              etag: decodeXml(first(entry, "getetag") ?? "").trim() || null,
              when,
            });
        }
        const next = first(answer.text, "sync-token");
        if (next === null)
          throw new CalendarError("unreachable", "iCloud did not send a sync token.");
        token = decodeXml(next).trim();
        if (!truncated) return { changes, cursor: token, full: cursor === null };
      }
      // Read afresh rather than be stuck behind a cursor whose changes no longer fit.
      throw new CalendarError(
        cursor === null ? "unreachable" : "cursor-expired",
        "iCloud sent more changes than one sync can read.",
      );
    },

    async readEvent(calendarId, eventId) {
      const url = within(calendarId, eventId);
      try {
        const { response, text } = await dav({ method: "GET", url });
        const when = mainWhen(text, timeZone);
        return when
          ? { id: eventId, removed: false, etag: response.headers.get("etag"), when }
          : null;
      } catch (error) {
        if (error instanceof CalendarError && isGone(error)) return { id: eventId, removed: true };
        throw error;
      }
    },

    async createEvent(calendarId, event, { key }): Promise<SavedEvent> {
      const url = within(calendarId, `${key}.ics`);
      try {
        return await put(url, event, { "if-none-match": "*" });
      } catch (error) {
        if (!(error instanceof CalendarError) || error.kind !== "changed-remotely") throw error;
        return put(url, event, {});
      }
    },

    updateEvent: async (calendarId, existing, event) =>
      put(
        within(calendarId, existing.id),
        event,
        existing.etag ? { "if-match": existing.etag } : {},
      ),

    async deleteEvent(calendarId, existing) {
      const url = within(calendarId, existing.id);
      await ignoreMissing(
        dav({ method: "DELETE", url, headers: existing.etag ? { "if-match": existing.etag } : {} }),
      );
    },
  };
}
