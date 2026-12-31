import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import type { IcsEvent } from "../ics";
import {
  CalendarError,
  type CalendarPort,
  errorFor,
  type NewEventId,
} from "../two-way/calendar-port";
import { retryAfterMs } from "../two-way/fault";
import { googleCalendar } from "../two-way/google-calendar";
import { icloudCalendar } from "../two-way/icloud-calendar";
import { microsoftCalendar } from "../two-way/microsoft-calendar";
import { type FetchLike, refreshAccess } from "../two-way/oauth-client";
import {
  type Clock,
  createPace,
  READ_LIMIT_MS,
  RUN_LIMIT_MS,
  WRITE_FLOOR_MS,
} from "../two-way/pacing";
import { type EventLink, outbound, pushedHash } from "../two-way/sync-plan";
import { MAX_REFUSED_IN_A_ROW, newEventKey, PROBES, runSync } from "../two-way/sync-run";

const token = () => randomBytes(16).toString("hex");
const client = { clientId: "client-a", clientSecret: null };

/** A clock that moves only when something sleeps. */
function fakeClock() {
  let time = 0;
  const slept: number[] = [];
  const clock: Clock = {
    now: () => time,
    sleep: async (ms) => {
      slept.push(ms);
      time += ms;
    },
    jitter: () => 0,
  };
  return { clock, slept, pass: (ms: number) => (time += ms) };
}

function answers(...list: Array<{ status: number; body?: unknown; retryAfter?: string }>) {
  return vi.fn<FetchLike>(async () => {
    const answer = list.length > 1 ? list.shift()! : list[0];
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status,
      headers: answer.retryAfter ? { "retry-after": answer.retryAfter } : {},
    });
  });
}

const reason = (value: string) => ({ error: { errors: [{ reason: value }] } });

describe("what a calendar's answer means", () => {
  it.each([
    [401, undefined, "signin"],
    [403, "rateLimitExceeded", "busy"],
    [403, "userRateLimitExceeded", "busy"],
    [403, "quotaExceeded", "busy"],
    [403, "dailyLimitExceeded", "busy"],
    [403, "insufficientPermissions", "signin"],
    [403, "accessNotConfigured", "setup"],
    [403, "domainPolicy", "refused"],
    [403, "forbiddenForNonOrganizer", "item"],
    [403, undefined, "item"],
    [400, undefined, "item"],
    [404, undefined, "missing"],
    [409, undefined, "exists"],
    [410, undefined, "cursor-expired"],
    [412, undefined, "changed-remotely"],
    [423, undefined, "busy"],
    [429, undefined, "busy"],
    [500, undefined, "unreachable"],
    [503, undefined, "busy"],
    [507, undefined, "full"],
  ] as const)("%i %s is %s", (status, why, kind) => {
    expect(errorFor(status, { reason: why }).kind).toBe(kind);
  });

  it("takes a claims challenge as a sign-in that no longer does", () => {
    const challenge = 'Bearer error="insufficient_claims"';
    expect(errorFor(403, { challenge }).kind).toBe("signin");
  });

  it("repeats nothing the provider wrote", async () => {
    const address = `${token()}@example.com`;
    const fetchImpl = answers({
      status: 403,
      body: { error: { message: address, errors: [{ reason: "x", message: address }] } },
    });
    const failed = await googleCalendar(fetchImpl, token())
      .ensureCalendar(address)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(CalendarError);
    const seen = `${(failed as Error).message} ${(failed as Error).stack} ${JSON.stringify(failed)}`;
    expect(seen).not.toContain(address);
  });

  it.each([
    ["invalid_grant", 400, "signin"],
    ["interaction_required", 400, "signin"],
    ["invalid_client", 401, "setup"],
    ["unauthorized_client", 400, "setup"],
    ["deleted_client", 400, "setup"],
    ["invalid_scope", 400, "setup"],
    ["invalid_request", 400, "setup"],
    ["admin_policy_enforced", 400, "refused"],
    ["temporarily_unavailable", 400, "busy"],
    ["something_new", 400, "unreachable"],
    ["slow_down", 429, "busy"],
    ["server_error", 500, "unreachable"],
  ])("a token answer of %s is %s", async (error, status, kind) => {
    const fetchImpl = answers({ status, body: { error } });
    await expect(refreshAccess(fetchImpl, "google", client, "r")).rejects.toMatchObject({ kind });
  });

  it("calls a wrong iCloud password a sign-in fault and nothing else one", async () => {
    const kindFor = async (status: number) => {
      const port = icloudCalendar(
        answers({ status }),
        { appleId: "pat@example.com", appPassword: token() },
        "UTC",
      );
      return port.ensureCalendar(null).catch((error: CalendarError) => error.kind);
    };
    expect(await kindFor(401)).toBe("signin");
    expect(await kindFor(403)).toBe("item");
    expect(await kindFor(429)).toBe("busy");
    expect(await kindFor(507)).toBe("full");
  });
});

describe("asking again", () => {
  const found = { status: 200, body: { id: "cal" } };

  it("waits 1, 2 and 4 seconds after a rate limit, then gives up", async () => {
    const { clock, slept } = fakeClock();
    const fetchImpl = answers({ status: 429 });
    const port = googleCalendar(fetchImpl, token(), { pace: createPace(clock) });
    await expect(port.ensureCalendar("cal")).rejects.toMatchObject({ kind: "busy" });
    expect(slept).toEqual([1_000, 2_000, 4_000]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("does what a short Retry-After says and stops on a long one", async () => {
    const short = fakeClock();
    const once = answers({ status: 429, retryAfter: "7" }, found);
    await googleCalendar(once, token(), { pace: createPace(short.clock) }).ensureCalendar("cal");
    expect(short.slept).toEqual([7_000]);

    const long = fakeClock();
    const port = googleCalendar(answers({ status: 429, retryAfter: "300" }), token(), {
      pace: createPace(long.clock),
    });
    await expect(port.ensureCalendar("cal")).rejects.toMatchObject({ retryAfterMs: 300_000 });
    expect(long.slept).toEqual([]);
  });

  it("asks only once after any other failure", async () => {
    for (const status of [400, 401, 500]) {
      const fetchImpl = answers({ status });
      await googleCalendar(fetchImpl, token())
        .ensureCalendar("cal")
        .catch(() => undefined);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("never asks twice for a new calendar", async () => {
    for (const make of [googleCalendar, microsoftCalendar]) {
      const fetchImpl = answers({ status: 429 });
      await expect(make(fetchImpl, token()).ensureCalendar(null)).rejects.toMatchObject({
        kind: "busy",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("gives writing its own time after slow reading, and then no more", () => {
    const { clock, pass } = fakeClock();
    const pace = createPace(clock);
    pass(RUN_LIMIT_MS + 1);
    expect(pace.open()).toBe(false);
    pace.startWriting();
    expect(pace.open()).toBe(true);
    pass(WRITE_FLOOR_MS);
    expect(pace.open()).toBe(false);
  });

  it("reads Retry-After as seconds or as a date", () => {
    expect(retryAfterMs("5")).toBe(5_000);
    expect(retryAfterMs("Thu, 01 Jan 1970 00:00:09 GMT", 4_000)).toBe(5_000);
    expect(retryAfterMs("soon")).toBeUndefined();
    expect(retryAfterMs(null)).toBeUndefined();
  });

  it("names the new Google calendar's time zone", async () => {
    const fetchImpl = answers(found);
    await googleCalendar(fetchImpl, token(), { timeZone: "Africa/Nairobi" }).ensureCalendar(null);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body))).toMatchObject({
      timeZone: "Africa/Nairobi",
    });
  });

  it("gives the same second id each time the first cannot be used", async () => {
    const event = {
      title: "T",
      description: "D",
      when: { kind: "day" as const, day: "2027-01-05" },
    };
    const made = async () => {
      const fetchImpl = answers(
        { status: 409 },
        { status: 404 },
        { status: 200, body: { id: "x" } },
      );
      await googleCalendar(fetchImpl, token()).createEvent("c", event, {
        key: "ab".repeat(32),
        mayExist: true,
      });
      return JSON.parse(String(fetchImpl.mock.calls[2][1].body)).id as string;
    };
    expect(await made()).toBe(await made());
  });
});

const todo = (id: number): IcsEvent => ({
  uid: `todo-${id}@modulus`,
  title: `Item ${id}`,
  when: { kind: "day", day: "2027-01-05" },
  description: null,
  url: null,
});
const todos = (count: number) => Array.from({ length: count }, (_, i) => todo(i + 1));

function port(over: Partial<CalendarPort>): CalendarPort {
  return {
    ensureCalendar: vi.fn(async () => "cal"),
    pullChanges: vi.fn(async () => ({ changes: [], cursor: "next", full: false })),
    readEvent: vi.fn(async () => null),
    createEvent: vi.fn(async (_calendar, _event, { key }) => ({ id: key, etag: "1" })),
    updateEvent: vi.fn(async (_calendar, existing) => ({ id: existing.id, etag: "2" })),
    deleteEvent: vi.fn(async () => undefined),
    ...over,
  };
}

const run = (
  calendar: CalendarPort,
  wanted: IcsEvent[],
  links: EventLink[] = [],
  over: Partial<Parameters<typeof runSync>[0]> = {},
) =>
  runSync({
    port: calendar,
    store: { setCalendar: vi.fn(), saveLinks: vi.fn(async () => undefined) },
    mover: { move: vi.fn(async () => true), unplace: vi.fn(async () => true) },
    calendarId: "cal",
    cursor: "c0",
    links,
    wanted,
    timeZone: "UTC",
    window: { from: "2026-12-01", to: "2027-03-01" },
    ...over,
  });

/** Refuses the to-dos with these titles, as a provider does one broken event. */
const refusing = (titles: string[], error = errorFor(400)) =>
  vi.fn<CalendarPort["createEvent"]>(async (_calendar, event, { key }) => {
    if (titles.includes(event.title)) throw error;
    return { id: key, etag: "1" };
  });

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Item ${from + i}`);

/** A pace with no time limit that starts each list at this point of its length. */
const startingAt = (point: number) => createPace({ ...fakeClock().clock, jitter: () => point });

/** A link whose event a full read does not list, as after a deletion in the calendar. */
const linkTo = (id: number, over: Partial<EventLink> = {}): EventLink => ({
  todoItemId: id,
  occursAt: null,
  externalEventId: `ev-${id}`,
  etag: "1",
  pushedHash: pushedHash(outbound(todo(id), "UTC")),
  ...over,
});

/** Lists nothing, and is a full read only when asked without a cursor, as a provider's is. */
const fullRead = () =>
  vi.fn(async (_calendar: string, cursor: string | null) => ({
    changes: [],
    cursor: "next",
    full: cursor === null,
  }));
const removed = vi.fn(async (_calendar: string, id: string) => ({ id, removed: true as const }));

describe("one item the calendar will not take", () => {
  it.each([400, 403])("leaves the others to go (%i)", async (status) => {
    const createEvent = refusing(["Item 3"], errorFor(status));
    const outcome = await run(port({ createEvent }), todos(5));
    expect(createEvent).toHaveBeenCalledTimes(5);
    expect(outcome).toMatchObject({ refused: 1, unreached: 0, stoppedBy: null, cursor: "next" });
  });

  it("is tried again at the next sync", async () => {
    const createEvent = refusing(["Item 1"]);
    await run(port({ createEvent }), todos(1));
    await run(port({ createEvent }), todos(1));
    expect(createEvent.mock.calls.map((call) => call[2].key)).toEqual([
      newEventKey("cal", { todoItemId: 1, occursAt: null }),
      newEventKey("cal", { todoItemId: 1, occursAt: null }),
    ]);
  });

  it("holds the cursor while a change made in the calendar is not dealt with", async () => {
    const link = linkTo(1, { pushedHash: pushedHash(outbound({ ...todo(1), title: "B" }, "UTC")) });
    const updateEvent = vi.fn(async () => Promise.reject(errorFor(403)));
    const pullChanges = vi.fn(async () => ({
      changes: [{ id: "ev-1", removed: false as const, etag: "9", when: todo(1).when }],
      cursor: "next",
      full: false,
    }));
    const outcome = await run(port({ updateEvent, pullChanges }), [todo(1)], [link]);
    expect(outcome).toMatchObject({ refused: 1, cursor: "c0" });
  });

  it("plans a refused write-back again when only a full read showed the deletion", async () => {
    const createEvent = refusing(["Item 1"]);
    const calendar = port({ createEvent, pullChanges: fullRead(), readEvent: removed });
    const mover = { move: vi.fn(async () => true), unplace: vi.fn(async () => false) };

    const first = await run(calendar, [todo(1)], [linkTo(1)], { mover, cursor: null });
    expect(first.cursor).toBeNull();
    await run(calendar, [todo(1)], [linkTo(1)], { mover, cursor: first.cursor });

    expect(mover.unplace).toHaveBeenCalledTimes(2);
    expect(createEvent).toHaveBeenCalledTimes(2);
  });

  it("does not report a to-do as moved back when its event was not saved", async () => {
    const link = linkTo(1, { pushedHash: pushedHash(outbound({ ...todo(1), title: "B" }, "UTC")) });
    const pullChanges = vi.fn(async () => ({
      changes: [{ id: "ev-1", removed: true as const }],
      cursor: "next",
      full: false,
    }));
    const createEvent = refusing(["Item 1"]);
    const outcome = await run(port({ createEvent, pullChanges }), [todo(1)], [link]);
    expect(outcome.movedBack).toEqual([]);
  });
});

describe("many items the calendar will not take", () => {
  it("still sends the good ones standing behind them", async () => {
    const createEvent = refusing(numbered(1, 30));
    const outcome = await run(port({ createEvent }), todos(40));
    expect(createEvent).toHaveBeenCalledTimes(40);
    expect(outcome).toMatchObject({ refused: 30, stoppedBy: null, progressed: true });
  });

  it("reaches a single good one in a later run, wherever it stands", async () => {
    const createEvent = refusing(numbered(1, 100));
    const first = await run(port({ createEvent }), todos(101), [], { pace: startingAt(0) });
    expect(first.progressed).toBe(false);
    const later = await run(port({ createEvent }), todos(101), [], { pace: startingAt(0.9) });
    expect(later.progressed).toBe(true);
  });

  it("stops after a few tries when the account takes nothing", async () => {
    const createEvent = vi.fn(async () => Promise.reject(errorFor(403)));
    const outcome = await run(port({ createEvent }), todos(500));
    expect(createEvent).toHaveBeenCalledTimes(MAX_REFUSED_IN_A_ROW + PROBES);
    expect(outcome.stoppedBy?.kind).toBe("refused");
    expect(outcome.cursor).toBe("c0");
  });

  it("does not let events it cannot read stop the ones it can write", async () => {
    const readEvent = vi.fn(async () => Promise.reject(errorFor(403)));
    const calendar = port({ pullChanges: fullRead(), readEvent });
    const links = Array.from({ length: 40 }, (_, i) => linkTo(i + 1));
    const outcome = await run(calendar, todos(41), links, { cursor: null });
    expect(calendar.createEvent).toHaveBeenCalledTimes(1);
    expect(readEvent).toHaveBeenCalledTimes(MAX_REFUSED_IN_A_ROW + PROBES);
    expect(outcome.progressed).toBe(true);
  });

  it.each([401, 429])("is not what a %i is: the run stops", async (status) => {
    const createEvent = vi.fn(async () => Promise.reject(errorFor(status)));
    const outcome = await run(port({ createEvent }), todos(3));
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(outcome.refused).toBe(0);
  });
});

describe("a calendar service that fails", () => {
  it.each([1, 3])("is left over, never a refusal, when only the items fail (%i)", async (n) => {
    const createEvent = vi.fn(async () => Promise.reject(errorFor(500)));
    const outcome = await run(port({ createEvent }), todos(n));
    expect(outcome).toMatchObject({ unreached: n, refused: 0, stoppedBy: null });
  });

  it("is an outage and no refusal once many fail and nothing gets through", async () => {
    const createEvent = vi.fn(async () => Promise.reject(errorFor(500)));
    const outcome = await run(port({ createEvent }), todos(40));
    expect(createEvent).toHaveBeenCalledTimes(MAX_REFUSED_IN_A_ROW + PROBES);
    expect(outcome.stoppedBy?.kind).toBe("unreachable");
    expect(outcome.progressed).toBe(false);
  });

  it("does not stop the others for one event that always fails", async () => {
    const createEvent = refusing(["Item 1"], errorFor(500));
    const outcome = await run(port({ createEvent }), todos(5));
    expect(createEvent).toHaveBeenCalledTimes(5);
    expect(outcome).toMatchObject({ unreached: 1, refused: 0, stoppedBy: null });
  });

  it("holds the cursor while an event it may have made is not linked", async () => {
    const createEvent = refusing(["Item 1"], errorFor(504));
    const calendar = port({ createEvent });
    let cursor: string | null = "c0";
    for (let sync = 0; sync < 3; sync += 1)
      cursor = (await run(calendar, todos(2), [], { cursor })).cursor;
    expect(cursor).toBe("c0");
  });
});

describe("a run that runs out of time", () => {
  it("acts on what was read however long it took, and gets further at every run", async () => {
    const { clock, pass } = fakeClock();
    const slow = () => pass(10_000);
    const calendar = port({
      pullChanges: fullRead(),
      readEvent: vi.fn(async (_calendar: string, id: string) => {
        slow();
        return id.startsWith("ev-") ? { id, removed: true as const } : null;
      }),
      createEvent: vi.fn(async (_calendar: string, _event: unknown, { key }: NewEventId) => {
        slow();
        return { id: key, etag: "1" };
      }),
    });
    const saved: EventLink[] = [];
    const store = {
      setCalendar: vi.fn(),
      saveLinks: vi.fn(async (changes: readonly object[]) => {
        saved.push(...(changes as EventLink[]));
      }),
    };
    const unfinished: boolean[] = [];

    for (let sync = 0; sync < 4 && saved.length < 8; sync += 1) {
      const waiting = Array.from({ length: 8 }, (_, i) =>
        linkTo(i + 1, { pushedHash: "0" }),
      ).filter((link) => !saved.some((done) => done.todoItemId === link.todoItemId));
      const before = saved.length;
      const outcome = await run(calendar, todos(8), [...waiting, ...saved], {
        store,
        cursor: null,
        pace: createPace(clock),
      });
      expect(outcome.stoppedBy).toBeNull();
      expect(saved.length).toBeGreaterThan(before);
      unfinished.push(outcome.unfinished);
    }
    expect(saved).toHaveLength(8);
    expect(unfinished).toEqual([true, true, false]);
  });

  it("writes what it had read when the calendar turns busy part way through", async () => {
    let reads = 0;
    const readEvent = vi.fn(async (_calendar: string, id: string) => {
      if ((reads += 1) > 2) throw errorFor(429);
      return { id, removed: true as const };
    });
    const calendar = port({ pullChanges: fullRead(), readEvent });
    const links = [1, 2, 3, 4].map((id) => linkTo(id, { pushedHash: "0" }));
    const outcome = await run(calendar, todos(4), links, { cursor: null });
    expect(calendar.createEvent).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({ progressed: true, cursor: null, stoppedBy: { kind: "busy" } });
  });

  it("still takes back an event made for a to-do deleted meanwhile", async () => {
    const { clock, pass } = fakeClock();
    const createEvent = vi.fn(async (_calendar: string, _event: unknown, { key }: NewEventId) => {
      pass(RUN_LIMIT_MS);
      return { id: key, etag: "1" };
    });
    const calendar = port({ createEvent });
    const store = {
      setCalendar: vi.fn(),
      saveLinks: vi.fn(async () => Promise.reject(new AppError("VALIDATION", "gone"))),
    };
    await run(calendar, todos(2), [], { store, pace: createPace(clock) });
    expect(calendar.deleteEvent).toHaveBeenCalledTimes(1);
  });
});

describe("things that change or end part way", () => {
  it("is not finished when an event changed while it was being written", async () => {
    const updateEvent = vi.fn(async () => Promise.reject(errorFor(412)));
    const link = linkTo(1, { pushedHash: "0" });
    const outcome = await run(port({ updateEvent }), [todo(1)], [link]);
    expect(outcome).toMatchObject({ contested: true, stoppedBy: null, refused: 0 });
  });

  it("goes on removing orphans after one had changed", async () => {
    const deleteEvent = vi.fn(async () => Promise.reject(errorFor(412)));
    const calendar = port({ deleteEvent });
    const store = {
      setCalendar: vi.fn(),
      saveLinks: vi.fn(async () => Promise.reject(new AppError("VALIDATION", "gone"))),
    };
    await run(calendar, todos(3), [], { store });
    expect(deleteEvent).toHaveBeenCalledTimes(3);
  });

  it("stops reading before the sign-in can run out, and writes what it has", async () => {
    const { clock, pass } = fakeClock();
    const readEvent = vi.fn(async (_calendar: string, id: string) => {
      pass(READ_LIMIT_MS);
      return { id, removed: true as const };
    });
    const calendar = port({ pullChanges: fullRead(), readEvent });
    const links = [1, 2, 3].map((id) => linkTo(id, { pushedHash: "0" }));
    const outcome = await run(calendar, todos(3), links, { cursor: null, pace: createPace(clock) });
    expect(readEvent).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ unfinished: true, stoppedBy: null, progressed: true });
  });

  it("tries a refused write-back again after a move that only a full read showed", async () => {
    const readEvent = vi.fn(async (_calendar: string, id: string) => ({
      id,
      removed: false as const,
      etag: "9",
      when: { kind: "day" as const, day: "2027-01-20" },
    }));
    const updateEvent = vi.fn(async () => Promise.reject(errorFor(400)));
    const calendar = port({ pullChanges: fullRead(), readEvent, updateEvent });
    const mover = { move: vi.fn(async () => false), unplace: vi.fn(async () => true) };

    const first = await run(calendar, [todo(1)], [linkTo(1)], { mover, cursor: null });
    await run(calendar, [todo(1)], [linkTo(1)], { mover, cursor: first.cursor });

    expect(first.cursor).toBeNull();
    expect(updateEvent).toHaveBeenCalledTimes(2);
  });

  const endless = (body: (call: number) => unknown) => {
    let call = 0;
    return vi.fn<FetchLike>(async () => new Response(JSON.stringify(body((call += 1)))));
  };
  const window = { from: "2026-12-01", to: "2027-03-01" };

  it.each([
    ["google", googleCalendar, "c0", () => ({ items: [], nextPageToken: "n" })],
    [
      "microsoft",
      microsoftCalendar,
      `${window.from}|https://graph.microsoft.com/v1.0/delta`,
      () => ({ value: [], "@odata.nextLink": "https://graph.microsoft.com/v1.0/next" }),
    ],
  ] as const)("reads %s afresh when the changes overflow", async (_name, make, cursor, body) => {
    const calendar = make(endless(body), token());
    await expect(calendar.pullChanges("c", cursor, window)).rejects.toMatchObject({
      kind: "cursor-expired",
    });
    await expect(calendar.pullChanges("c", null, window)).rejects.toMatchObject({
      kind: "unreachable",
    });
  });
});
