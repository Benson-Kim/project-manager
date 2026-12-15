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
        googleCalendar(changed.fetchImpl, access()).saveEvent("c", { id: "e", etag: '"7"' }, event),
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
        googleCalendar(fakeFetch({ status: 503 }).fetchImpl, access()).pullChanges(
          "c",
          "t",
          window,
        ),
      ),
    ).toBe("unavailable");
  });

  it("creates the app calendar again when the stored one is gone", async () => {
    const { calls, fetchImpl } = fakeFetch(
      { status: 404 },
      { status: 200, body: { id: "new-cal" } },
    );
    expect(await googleCalendar(fetchImpl, access()).ensureCalendar("old-cal")).toBe("new-cal");
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ summary: "Modulus to-dos" });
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
    ).toBe("rejected");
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
    const saved = await microsoftCalendar(fetchImpl, access()).saveEvent("c", null, {
      title: "Review",
      description: "Project: Alpha",
      when: { kind: "day", day: "2026-12-24" },
    });
    expect(saved).toEqual({ id: "e1", etag: "W/2" });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      isAllDay: true,
      showAs: "busy",
      end: { dateTime: "2026-12-25T00:00:00", timeZone: "UTC" },
    });
  });
});
