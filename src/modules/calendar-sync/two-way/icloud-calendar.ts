import { randomUUID } from "node:crypto";

import { escapeText, foldLine, type IcsWhen, nextDay } from "../ics";
import {
  type BusyBlock,
  CALENDAR_NAME,
  type CalendarPort,
  CalendarError,
  errorFor,
  ignoreMissing,
  MAX_PAGES,
  type OutboundEvent,
  type PullResult,
  type RemoteChange,
  type SavedEvent,
  type SyncWindow,
} from "./calendar-port";
import { type FetchLike, OUTBOUND_TIMEOUT_MS } from "./oauth-client";
import { knownTimeZone, wallToInstant } from "./wall-clock";

export const ICLOUD_ORIGIN = "https://caldav.icloud.com";
export const MAX_REDIRECTS = 5;
const MAX_CALENDARS = 20;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';

export type IcloudCredentials = { appleId: string; appPassword: string };

const outside = () => new CalendarError("rejected", "The calendar pointed outside iCloud.");

/** Only https on an icloud.com host, on the default port, with no user info. */
export function icloudUrl(link: string, base: string = ICLOUD_ORIGIN): URL {
  let url: URL;
  try {
    url = new URL(link, base);
  } catch {
    throw outside();
  }
  const host = url.hostname.toLowerCase();
  const icloud = host === "icloud.com" || host.endsWith(".icloud.com");
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || !icloud)
    throw outside();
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
  return zone ? wallToInstant(wall, zone) : null;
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

const compactUtc = (instant: string) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const compactDay = (day: string) => day.replace(/-/g, "");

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
    `DTSTAMP:${compactUtc(now.toISOString())}`,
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
  method: "PROPFIND" | "REPORT" | "MKCALENDAR" | "PUT" | "DELETE";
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
        throw new CalendarError("unavailable", "iCloud could not be reached.");
      }
      if (REDIRECTS.has(response.status)) {
        url = icloudUrl(response.headers.get("location") ?? "", url.href);
        continue;
      }
      const text = await response.text().catch(() => "");
      if (response.status === 401) {
        throw new CalendarError(
          "rejected",
          "iCloud did not accept the Apple ID or app-specific password.",
        );
      }
      if (!response.ok) {
        if (/valid-sync-token/i.test(text))
          throw new CalendarError("cursor-expired", "iCloud asked for a full read.");
        throw errorFor(response.status);
      }
      return { response, url, text };
    }
    throw new CalendarError("rejected", "iCloud redirected too many times.");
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
      throw new CalendarError("unavailable", "iCloud did not name the account's calendars.");
    const principal = await dav({
      method: "PROPFIND",
      url: icloudUrl(principalHref, root.url.href),
      depth: "0",
      body: `<d:propfind ${NS}><d:prop><c:calendar-home-set/></d:prop></d:propfind>`,
    });
    const homeHref = hrefIn(principal.text, "calendar-home-set");
    if (!homeHref)
      throw new CalendarError("unavailable", "iCloud did not name the account's calendars.");
    return icloudUrl(homeHref, principal.url.href);
  }

  const calendarHome = () =>
    (home ??= findHome().catch((error: unknown) => {
      home = null;
      throw error;
    }));

  function within(calendarId: string, link: string): URL {
    const calendar = icloudUrl(calendarId);
    const url = icloudUrl(link, calendar.href);
    if (url.origin !== calendar.origin || !url.pathname.startsWith(calendar.pathname))
      throw outside();
    return url;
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
          const event =
            data === null
              ? undefined
              : vevents(decodeXml(data)).find((block) => !icsLine(block, "RECURRENCE-ID"));
          const when = event ? whenOf(event, timeZone) : null;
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
          throw new CalendarError("unavailable", "iCloud did not send a sync token.");
        token = decodeXml(next).trim();
        if (!truncated) return { changes, cursor: token };
      }
      throw new CalendarError("unavailable", "iCloud sent more changes than one sync can read.");
    },

    async saveEvent(calendarId, existing, event): Promise<SavedEvent> {
      const url = existing
        ? within(calendarId, existing.id)
        : within(calendarId, `${randomUUID()}.ics`);
      const uid = (url.pathname.split("/").pop() ?? "").replace(/\.ics$/i, "");
      const condition: Record<string, string> = existing
        ? existing.etag
          ? { "if-match": existing.etag }
          : {}
        : { "if-none-match": "*" };
      const answer = await dav({
        method: "PUT",
        url,
        body: eventBody(uid, event, now()),
        contentType: "text/calendar; charset=utf-8",
        headers: condition,
      });
      return { id: url.href, etag: answer.response.headers.get("etag") };
    },

    async deleteEvent(calendarId, existing) {
      const url = within(calendarId, existing.id);
      await ignoreMissing(
        dav({ method: "DELETE", url, headers: existing.etag ? { "if-match": existing.etag } : {} }),
      );
    },

    async busyBlocks(window: SyncWindow): Promise<BusyBlock[]> {
      const homeUrl = await calendarHome();
      const listing = await dav({
        method: "PROPFIND",
        url: homeUrl,
        depth: "1",
        body: `<d:propfind ${NS}><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>`,
      });
      const calendars = elements(listing.text, "response")
        .filter((entry) => /<(?:[\w-]+:)?calendar\b/i.test(first(entry, "resourcetype") ?? ""))
        .filter((entry) => decodeXml(first(entry, "displayname") ?? "").trim() !== CALENDAR_NAME)
        .map((entry) => icloudUrl(decodeXml(first(entry, "href") ?? "").trim(), listing.url.href))
        .slice(0, MAX_CALENDARS);
      const start = `${compactDay(window.from)}T000000Z`;
      const end = `${compactDay(nextDay(window.to))}T000000Z`;
      const blocks: BusyBlock[] = [];
      for (const calendar of calendars) {
        const answer = await dav({
          method: "REPORT",
          url: calendar,
          depth: "1",
          body: `<c:calendar-query ${NS}><d:prop><c:calendar-data><c:expand start="${start}" end="${end}"/></c:calendar-data></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`,
        });
        for (const data of elements(answer.text, "calendar-data")) {
          for (const event of vevents(decodeXml(data))) {
            if (icsLine(event, "TRANSP")?.value.toUpperCase() === "TRANSPARENT") continue;
            const when = whenOf(event, timeZone);
            if (when?.kind === "time") blocks.push({ start: when.start, end: when.end });
            if (when?.kind === "day") {
              blocks.push({
                start: wallToInstant(`${when.day}T00:00`, timeZone),
                end: wallToInstant(`${nextDay(when.day)}T00:00`, timeZone),
              });
            }
          }
        }
      }
      return blocks;
    },
  };
}
