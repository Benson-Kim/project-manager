import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { CalendarError } from "../two-way/calendar-port";
import { icloudCalendar, icloudUrl, MAX_REDIRECTS } from "../two-way/icloud-calendar";

const credentials = () => ({
  appleId: "person@example.com",
  appPassword: randomBytes(12).toString("hex"),
});
const redirect = (location: string) => new Response(null, { status: 301, headers: { location } });
const xml = (body: string, status = 207) => new Response(body, { status });

describe("iCloud addresses", () => {
  it("accepts only https icloud.com hosts on the default port", () => {
    expect(icloudUrl("https://p42-caldav.icloud.com/123/calendars/").host).toBe(
      "p42-caldav.icloud.com",
    );
    expect(icloudUrl("/123/principal/").href).toBe("https://caldav.icloud.com/123/principal/");
    for (const link of [
      "http://caldav.icloud.com/",
      "https://evilicloud.com/",
      "https://icloud.com.example.net/",
      "https://user:pw@caldav.icloud.com/",
      "https://caldav.icloud.com:8443/",
      "https://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      "//example.net/x",
      "javascript:alert(1)",
    ]) {
      expect(() => icloudUrl(link), link).toThrow(CalendarError);
    }
  });

  it("follows discovery redirects within iCloud and refuses one that leaves it", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(redirect("https://p07-caldav.icloud.com/"))
      .mockResolvedValueOnce(
        xml(
          "<d:multistatus xmlns:d='DAV:'><d:response><d:propstat><d:prop><d:current-user-principal><d:href>/77/principal/</d:href></d:current-user-principal></d:prop></d:propstat></d:response></d:multistatus>",
        ),
      )
      .mockResolvedValueOnce(redirect("http://169.254.169.254/latest/"));
    const port = icloudCalendar(fetchImpl, credentials(), "Africa/Nairobi");
    await expect(port.ensureCalendar(null)).rejects.toMatchObject({ kind: "rejected" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[1][0]).toBe("https://p07-caldav.icloud.com/");
    expect(fetchImpl.mock.calls[2][0]).toBe("https://p07-caldav.icloud.com/77/principal/");
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init.redirect).toBe("manual");
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.headers.authorization).toMatch(/^Basic /);
    }
  });

  it("stops after a bounded number of redirects", async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => redirect("https://caldav.icloud.com/loop/"));
    const port = icloudCalendar(fetchImpl, credentials(), "UTC");
    await expect(port.ensureCalendar(null)).rejects.toMatchObject({ kind: "rejected" });
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });
});

describe("iCloud changes", () => {
  const calendar = "https://p07-caldav.icloud.com/77/calendars/abc/";

  it("reads moved and removed events and keeps the sync token", async () => {
    const data = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:one",
      "DTSTART;TZID=Africa/Nairobi:20261214T090000",
      "DTEND;TZID=Africa/Nairobi:20261214T100000",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const body = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
      <d:response><d:href>/77/calendars/abc/one.ics</d:href><d:propstat><d:prop><d:getetag>"e1"</d:getetag><c:calendar-data>${data}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      <d:response><d:href>/77/calendars/abc/two.ics</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>
      <d:sync-token>https://p07-caldav.icloud.com/sync/9</d:sync-token></d:multistatus>`;
    const fetchImpl = vi.fn().mockResolvedValueOnce(xml(body));
    const result = await icloudCalendar(fetchImpl, credentials(), "UTC").pullChanges(
      calendar,
      "old",
      {
        from: "2026-12-01",
        to: "2026-12-31",
      },
    );
    expect(result.cursor).toBe("https://p07-caldav.icloud.com/sync/9");
    expect(result.changes).toEqual([
      {
        id: `${calendar}one.ics`,
        removed: false,
        etag: '"e1"',
        when: { kind: "time", start: "2026-12-14T06:00:00.000Z", end: "2026-12-14T07:00:00.000Z" },
      },
      { id: `${calendar}two.ics`, removed: true },
    ]);
  });

  it("asks for a full read when the sync token is no longer valid", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(xml("<d:error xmlns:d='DAV:'><d:valid-sync-token/></d:error>", 403));
    await expect(
      icloudCalendar(fetchImpl, credentials(), "UTC").pullChanges(calendar, "old", {
        from: "2026-12-01",
        to: "2026-12-31",
      }),
    ).rejects.toMatchObject({ kind: "cursor-expired" });
  });

  it("makes an event under the app's own file name, and replaces the one already there", async () => {
    const key = "ab".repeat(32);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 412 }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: { etag: '"e2"' } }));
    const saved = await icloudCalendar(fetchImpl, credentials(), "UTC").createEvent(
      calendar,
      { title: "x", description: "y", when: { kind: "day", day: "2026-12-14" } },
      { key, mayExist: false },
    );
    expect(saved).toEqual({ id: `${calendar}${key}.ics`, etag: '"e2"' });
    const sent = fetchImpl.mock.calls.map((call) => new Headers(call[1].headers));
    expect(sent[0]!.get("if-none-match")).toBe("*");
    expect(sent[1]!.has("if-none-match")).toBe(false);
    expect(String(fetchImpl.mock.calls[1]![1].body)).toContain(`UID:${key}`);
  });

  it("reads one event: deleted, moved, or there with a time it cannot read", async () => {
    const read = (answer: Response) =>
      icloudCalendar(vi.fn().mockResolvedValueOnce(answer), credentials(), "UTC").readEvent(
        calendar,
        `${calendar}one.ics`,
      );
    const event = (start: string) =>
      new Response(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n${start}\r\nEND:VEVENT\r\nEND:VCALENDAR`, {
        status: 200,
        headers: { etag: '"e3"' },
      });
    expect(await read(new Response(null, { status: 404 }))).toEqual({
      id: `${calendar}one.ics`,
      removed: true,
    });
    expect(await read(event("DTSTART;VALUE=DATE:20261216"))).toEqual({
      id: `${calendar}one.ics`,
      removed: false,
      etag: '"e3"',
      when: { kind: "day", day: "2026-12-16" },
    });
    expect(await read(event("DTSTART;TZID=Nowhere/Land:20261216T090000"))).toBeNull();
  });

  it("refuses to write or delete outside the to-do calendar", async () => {
    const fetchImpl = vi.fn();
    const port = icloudCalendar(fetchImpl, credentials(), "UTC");
    const event = {
      title: "x",
      description: "y",
      when: { kind: "day" as const, day: "2026-12-14" },
    };
    await expect(
      port.updateEvent(
        calendar,
        { id: "https://p07-caldav.icloud.com/77/calendars/other/x.ics", etag: null },
        event,
      ),
    ).rejects.toMatchObject({ kind: "rejected" });
    await expect(
      port.deleteEvent(calendar, { id: "https://example.net/x.ics", etag: null }),
    ).rejects.toMatchObject({ kind: "rejected" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
