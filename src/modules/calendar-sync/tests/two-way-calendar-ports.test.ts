import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CalendarError } from "../two-way/calendar-port";
import { googleCalendar } from "../two-way/google-calendar";
import { graphLink, microsoftCalendar } from "../two-way/microsoft-calendar";

type Call = { url: string; init: RequestInit };

function fakeFetch(...answers: Array<{ status: number; body?: unknown }>) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = answers.shift() ?? { status: 500 };
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status,
    });
  };
  return { calls, fetchImpl };
}

const access = () => randomBytes(16).toString("hex");
/** A pace that never waits and never asks again. */
const pace = {
  reading: () => true,
  startWriting: () => undefined,
  open: () => true,
  offset: () => 0,
  retry: async () => false,
};
const window = { from: "2026-12-01", to: "2026-12-31" };
const header = (call: Call, name: string) => (call.init.headers as Record<string, string>)[name];

async function kindOf(work: Promise<unknown>) {
  try {
    await work;
    return "none";
  } catch (error) {
    return error instanceof CalendarError ? error.kind : "other";
  }
}

describe("google calendar", () => {
  it("pages through changes, keeps the sync token and reads cancelled events as removed", async () => {
    const bearer = access();
    const { calls, fetchImpl } = fakeFetch(
      {
        status: 200,
        body: {
          items: [{ id: "a", etag: '"1"', start: { date: "2026-12-05" } }],
          nextPageToken: "p2",
        },
      },
      {
        status: 200,
        body: {
          items: [
            { id: "b", status: "cancelled" },
            {
              id: "c",
              start: { dateTime: "2026-12-06T10:00:00+03:00" },
              end: { dateTime: "2026-12-06T11:00:00+03:00" },
            },
          ],
          nextSyncToken: "next",
        },
      },
    );
    const result = await googleCalendar(fetchImpl, bearer).pullChanges("cal@x", "prev", window);
    expect(result.cursor).toBe("next");
    expect(result.changes).toEqual([
      { id: "a", removed: false, etag: '"1"', when: { kind: "day", day: "2026-12-05" } },
      { id: "b", removed: true },
      {
        id: "c",
        removed: false,
        etag: null,
        when: { kind: "time", start: "2026-12-06T07:00:00.000Z", end: "2026-12-06T08:00:00.000Z" },
      },
    ]);
    expect(calls[0].url).toContain("syncToken=prev");
    expect(calls[1].url).toContain("pageToken=p2");
    for (const call of calls) {
      expect(call.init.redirect).toBe("error");
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
      expect(header(call, "authorization")).toBe(`Bearer ${bearer}`);
    }
  });

  it("maps an expired sync token, a changed event and an already deleted event", async () => {
    expect(
      await kindOf(
        googleCalendar(fakeFetch({ status: 410 }).fetchImpl, access()).pullChanges(
          "c",
          "t",
          window,
        ),
      ),
    ).toBe("cursor-expired");
    const changed = fakeFetch({ status: 412 });
    const event = {
      title: "T",
      description: "D",
      when: { kind: "day" as const, day: "2026-12-05" },
    };
    expect(
      await kindOf(
        googleCalendar(changed.fetchImpl, access()).updateEvent(
          "c",
          { id: "e", etag: '"7"' },
          event,
        ),
      ),
    ).toBe("changed-remotely");
    expect(header(changed.calls[0], "if-match")).toBe('"7"');
    expect(JSON.parse(String(changed.calls[0].init.body)).end).toEqual({ date: "2026-12-06" });
    expect(
      await kindOf(
        googleCalendar(fakeFetch({ status: 404 }).fetchImpl, access()).deleteEvent("c", {
          id: "e",
          etag: null,
        }),
      ),
    ).toBe("none");
    expect(
      await kindOf(
        googleCalendar(fakeFetch({ status: 503 }).fetchImpl, access(), { pace }).pullChanges(
          "c",
          "t",
          window,
        ),
      ),
    ).toBe("busy");
  });

  const TO_DO = {
    title: "T",
    description: "D",
    when: { kind: "day" as const, day: "2026-12-05" },
  };
  const KEY = { key: "ab".repeat(32), mayExist: false };

  it("makes an event under the app's own id, so making it twice changes the one already there", async () => {
    const { calls, fetchImpl } = fakeFetch(
      { status: 409 },
      { status: 200, body: { id: KEY.key, etag: '"2"', status: "confirmed" } },
    );
    const saved = await googleCalendar(fetchImpl, access()).createEvent("c", TO_DO, KEY);
    expect(saved).toEqual({ id: KEY.key, etag: '"2"' });
    expect(JSON.parse(String(calls[0].init.body)).id).toBe(KEY.key);
    expect(calls[1].init.method).toBe("PUT");
    expect(calls[1].url).toContain(`/events/${KEY.key}`);
    expect(JSON.parse(String(calls[1].init.body)).status).toBe("confirmed");
  });

  it("takes a new id when Google will not bring the deleted event back", async () => {
    for (const refusal of [
      { status: 404 },
      { status: 200, body: { id: KEY.key, status: "cancelled" } },
    ]) {
      const { calls, fetchImpl } = fakeFetch({ status: 409 }, refusal, {
        status: 200,
        body: { id: "fresh", etag: '"1"' },
      });
      const saved = await googleCalendar(fetchImpl, access()).createEvent("c", TO_DO, KEY);
      expect(saved.id).toBe("fresh");
      const spare = JSON.parse(String(calls[2].init.body)).id;
      expect(spare).toMatch(/^[0-9a-f]{64}$/);
      expect(spare).not.toBe(KEY.key);
    }
  });

  it("says whether a read was a full one, and asks for large pages", async () => {
    const answer = { status: 200, body: { items: [], nextSyncToken: "n" } };
    const { calls, fetchImpl } = fakeFetch(answer, answer);
    const port = googleCalendar(fetchImpl, access());
    expect((await port.pullChanges("c", null, window)).full).toBe(true);
    expect((await port.pullChanges("c", "n", window)).full).toBe(false);
    expect(calls[0].url).toContain("maxResults=2500");
  });

  it("reads one event by its id: gone, deleted or where it is now", async () => {
    const read = (reply: Parameters<typeof fakeFetch>[0]) =>
      googleCalendar(fakeFetch(reply).fetchImpl, access(), { pace }).readEvent("c", "e");
    expect(await read({ status: 404 })).toEqual({ id: "e", removed: true });
    expect(await read({ status: 200, body: { id: "e", status: "cancelled" } })).toEqual({
      id: "e",
      removed: true,
    });
    expect(
      await read({ status: 200, body: { id: "e", start: { date: "2026-12-05" } } }),
    ).toMatchObject({ removed: false, when: { kind: "day", day: "2026-12-05" } });
    expect(await read({ status: 200, body: { id: "e" } })).toBeNull();
    expect(await kindOf(read({ status: 503 }))).toBe("busy");
  });

  it("creates the app calendar again when the stored one is gone", async () => {
    const { calls, fetchImpl } = fakeFetch(
      { status: 404 },
      { status: 200, body: { id: "new-cal" } },
    );
    expect(await googleCalendar(fetchImpl, access()).ensureCalendar("old-cal")).toBe("new-cal");
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ summary: "Modulus to-dos" });
  });

  const refusal = (reason: string) => ({ status: 403, body: { error: { errors: [{ reason }] } } });

  it("replaces a calendar that is deleted or out of reach, and no other refused one", async () => {
    for (const answer of [{ status: 410 }, refusal("forbidden")]) {
      const { fetchImpl } = fakeFetch(answer, { status: 200, body: { id: "new-cal" } });
      expect(await googleCalendar(fetchImpl, access()).ensureCalendar("old-cal")).toBe("new-cal");
    }
    const { calls, fetchImpl } = fakeFetch(refusal("domainPolicy"));
    expect(await kindOf(googleCalendar(fetchImpl, access()).ensureCalendar("old-cal"))).toBe(
      "refused",
    );
    expect(calls).toHaveLength(1);
  });
});

describe("microsoft calendar", () => {
  it("only follows links on the Graph host over https", () => {
    expect(graphLink("https://graph.microsoft.com/v1.0/me/events?$skip=1")).toContain(
      "graph.microsoft.com",
    );
    for (const link of [
      "http://graph.microsoft.com/v1.0/x",
      "https://graph.microsoft.com.evil.test/v1.0/x",
      "https://user:pw@graph.microsoft.com/v1.0/x",
      "https://graph.microsoft.com:8443/v1.0/x",
      "https://169.254.169.254/latest",
      "file:///etc/passwd",
      "not a link",
    ]) {
      expect(() => graphLink(link)).toThrow(CalendarError);
    }
  });

  it("refuses a delta link that points elsewhere", async () => {
    const { calls, fetchImpl } = fakeFetch({
      status: 200,
      body: { value: [], "@odata.deltaLink": "https://internal.test/steal" },
    });
    expect(
      await kindOf(microsoftCalendar(fetchImpl, access()).pullChanges("c", null, window)),
    ).toBe("unreachable");
    expect(calls).toHaveLength(1);
  });

  it("reuses the delta link only for the same window and reads removals", async () => {
    const link = "https://graph.microsoft.com/v1.0/me/calendars/c/calendarView/delta?$deltatoken=z";
    const { calls, fetchImpl } = fakeFetch(
      {
        status: 200,
        body: {
          value: [
            { id: "x", "@removed": { reason: "deleted" } },
            {
              id: "y",
              "@odata.etag": "W/1",
              isAllDay: true,
              start: { dateTime: "2026-12-09T00:00:00.0000000" },
              end: { dateTime: "2026-12-10T00:00:00.0000000" },
            },
          ],
          "@odata.deltaLink": link,
        },
      },
      { status: 200, body: { value: [], "@odata.deltaLink": link } },
    );
    const port = microsoftCalendar(fetchImpl, access());
    const first = await port.pullChanges("c", `${window.from}|${link}`, window);
    expect(calls[0].url).toBe(link);
    expect(first.changes).toEqual([
      { id: "x", removed: true },
      { id: "y", removed: false, etag: "W/1", when: { kind: "day", day: "2026-12-09" } },
    ]);
    await port.pullChanges("c", first.cursor, { from: "2026-12-02", to: "2027-01-01" });
    expect(calls[1].url).toContain("startDateTime=2026-12-02");
  });

  it("sends an all-day event that ends the next day and shows as busy", async () => {
    const { calls, fetchImpl } = fakeFetch({
      status: 201,
      body: { id: "e1", "@odata.etag": "W/2" },
    });
    const saved = await microsoftCalendar(fetchImpl, access()).createEvent(
      "c",
      {
        title: "Review",
        description: "Project: Alpha",
        when: { kind: "day", day: "2026-12-24" },
      },
      { key: "cd".repeat(32), mayExist: false },
    );
    expect(calls).toHaveLength(1);
    expect(saved).toEqual({ id: "e1", etag: "W/2" });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      isAllDay: true,
      showAs: "busy",
      end: { dateTime: "2026-12-25T00:00:00", timeZone: "UTC" },
      singleValueExtendedProperties: [{ value: "cd".repeat(32) }],
    });
  });

  it("finds the event an earlier run made by the app's own name for it, and updates that one", async () => {
    const key = "ef".repeat(32);
    const { calls, fetchImpl } = fakeFetch(
      { status: 200, body: { value: [{ id: "made-before" }] } },
      { status: 200, body: { id: "made-before", "@odata.etag": "W/3" } },
    );
    const saved = await microsoftCalendar(fetchImpl, access()).createEvent(
      "c",
      { title: "T", description: "D", when: { kind: "day", day: "2026-12-24" } },
      { key, mayExist: true },
    );
    expect(saved).toEqual({ id: "made-before", etag: "W/3" });
    expect(new URL(calls[0].url).searchParams.get("$filter")).toContain(`ep/value eq '${key}'`);
    expect(calls[1].init.method).toBe("PATCH");
  });

  it("reads one event by its id: gone, where it is now, or there with no time it can read", async () => {
    const read = (reply: Parameters<typeof fakeFetch>[0]) =>
      microsoftCalendar(fakeFetch(reply).fetchImpl, access()).readEvent("c", "e");
    expect(await read({ status: 404 })).toEqual({ id: "e", removed: true });
    expect(await read({ status: 200, body: { id: "e" } })).toBeNull();
    const timed = {
      id: "e",
      start: { dateTime: "2027-05-09T08:00:00.0000000" },
      end: { dateTime: "2027-05-09T09:00:00.0000000" },
    };
    expect(await read({ status: 200, body: timed })).toMatchObject({
      removed: false,
      when: { kind: "time", start: "2027-05-09T08:00:00.000Z" },
    });
  });

  it("says a read of a new window is a full one", async () => {
    const link = "https://graph.microsoft.com/v1.0/me/calendars/c/calendarView/delta?$deltatoken=z";
    const answer = { status: 200, body: { value: [], "@odata.deltaLink": link } };
    const { fetchImpl } = fakeFetch(answer, answer, answer);
    const port = microsoftCalendar(fetchImpl, access());
    expect((await port.pullChanges("c", null, window)).full).toBe(true);
    expect((await port.pullChanges("c", `${window.from}|${link}`, window)).full).toBe(false);
    expect((await port.pullChanges("c", `2026-01-01|${link}`, window)).full).toBe(true);
  });
});
