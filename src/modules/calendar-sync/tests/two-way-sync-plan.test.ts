import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IcsEvent } from "../ics";
import { type CalendarPort, CalendarError } from "../two-way/calendar-port";
import { type EventLink, eventKey, outbound, planSync, pushedHash } from "../two-way/sync-plan";
import { runSync } from "../two-way/sync-run";

const ZONE = "Asia/Kolkata";
const WINDOW = { from: "2026-12-01", to: "2027-03-01" };
const timed = (uid: string, start: string, end: string): IcsEvent => ({
  uid,
  title: "Review",
  when: { kind: "time", start, end },
  description: null,
  url: null,
});
const ONE = timed("todo-7@modulus", "2026-12-14T09:00", "2026-12-14T10:00");
const hashOf = (event: IcsEvent) => pushedHash(outbound(event, ZONE));
const link = (over: Partial<EventLink> = {}): EventLink => ({
  todoItemId: 7,
  occursAt: null,
  externalEventId: "ev-7",
  etag: "e1",
  pushedHash: hashOf(ONE),
  ...over,
});
const plan = (over: Partial<Parameters<typeof planSync>[0]>) =>
  planSync({ wanted: [ONE], links: [link()], remote: [], timeZone: ZONE, window: WINDOW, ...over });

describe("two-way sync plan", () => {
  it("reads the to-do and occurrence time from the feed's event ids", () => {
    expect(eventKey("todo-7@modulus")).toEqual({ todoItemId: 7, occursAt: null });
    expect(eventKey("todo-7-20261214090000@modulus")).toEqual({
      todoItemId: 7,
      occursAt: "2026-12-14T09:00:00",
    });
    expect(eventKey("someone-else@example.com")).toBeNull();
  });

  it("sends every occurrence of a to-do that repeats within a day", () => {
    const hourly = [
      timed("todo-9-20261214090000@modulus", "2026-12-14T09:00", "2026-12-14T09:30"),
      timed("todo-9-20261214100000@modulus", "2026-12-14T10:00", "2026-12-14T10:30"),
    ];
    const { saves } = plan({ wanted: hourly, links: [] });
    expect(saves.map((save) => save.key)).toEqual([
      { todoItemId: 9, occursAt: "2026-12-14T09:00:00" },
      { todoItemId: 9, occursAt: "2026-12-14T10:00:00" },
    ]);
  });

  it("sends a new to-do at the person's own wall clock", () => {
    const { saves } = plan({ links: [] });
    expect(saves).toHaveLength(1);
    expect(saves[0]?.existing).toBeNull();
    expect(saves[0]?.event.when).toEqual({
      kind: "time",
      start: "2026-12-14T03:30:00.000Z",
      end: "2026-12-14T04:30:00.000Z",
    });
    expect(saves[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps the hash stored by earlier versions, so an update re-sends nothing", () => {
    const { title, description, when } = outbound(ONE, ZONE);
    const stored = createHash("sha256")
      .update(JSON.stringify([title, description, when, false]))
      .digest("hex");
    expect(hashOf(ONE)).toBe(stored);
  });

  it("leaves an unchanged to-do and an echo of its own write alone", () => {
    const echo = {
      id: "ev-7",
      removed: false as const,
      etag: "e1",
      when: outbound(ONE, ZONE).when,
    };
    for (const remote of [[], [echo]]) {
      const result = plan({ remote });
      expect([...result.saves, ...result.moves, ...result.deletes]).toEqual([]);
    }
  });

  it("moves the to-do when only the calendar moved it", () => {
    const moved = {
      kind: "time" as const,
      start: "2026-12-15T05:30:00Z",
      end: "2026-12-15T06:30:00Z",
    };
    const result = plan({ remote: [{ id: "ev-7", removed: false, etag: "e2", when: moved }] });
    expect(result.moves[0]?.when).toEqual({
      kind: "time",
      start: "2026-12-15T11:00",
      end: "2026-12-15T12:00",
    });
    expect(result.saves).toEqual([]);
  });

  it("keeps the calendar's new ETag when only the event's details changed there", () => {
    const when = outbound(ONE, ZONE).when;
    const result = plan({ remote: [{ id: "ev-7", removed: false, etag: "e2", when }] });
    expect(result.relinks).toEqual([
      {
        key: { todoItemId: 7, occursAt: null },
        existing: { id: "ev-7", etag: "e2" },
        pushedHash: hashOf(ONE),
      },
    ]);
    expect([...result.saves, ...result.moves]).toEqual([]);
  });

  it("keeps the app's change when both sides changed", () => {
    const moved = {
      kind: "time" as const,
      start: "2026-12-15T05:30:00Z",
      end: "2026-12-15T06:30:00Z",
    };
    const result = plan({
      links: [link({ pushedHash: "0".repeat(64) })],
      remote: [{ id: "ev-7", removed: false, etag: "e2", when: moved }],
    });
    expect(result.saves[0]?.existing).toEqual({ id: "ev-7", etag: "e2" });
    expect(result.movedBack).toEqual([{ todoItemId: 7, occursAt: null }]);
  });

  it("takes a to-do off the planner when its event was deleted, never deleting it", () => {
    const result = plan({ remote: [{ id: "ev-7", removed: true }] });
    expect(result.unplaces.map((u) => u.key)).toEqual([{ todoItemId: 7, occursAt: null }]);
    expect(result.deletes).toEqual([]);
  });

  it("removes events no longer wanted, but not occurrences from before the window", () => {
    const old = link({ todoItemId: 8, occursAt: "2026-11-01T09:00:00", externalEventId: "ev-8" });
    const result = plan({ wanted: [], links: [link(), old] });
    expect(result.deletes.map((d) => d.key.todoItemId)).toEqual([7]);
  });
});

function fakePort(over: Partial<CalendarPort> = {}): CalendarPort {
  return {
    ensureCalendar: vi.fn(async () => "cal-1"),
    pullChanges: vi.fn(async () => ({ changes: [], cursor: "next" })),
    saveEvent: vi.fn(async (_id, existing) => ({ id: existing?.id ?? "new-ev", etag: "s1" })),
    deleteEvent: vi.fn(async () => undefined),
    ...over,
  };
}
const mover = { move: vi.fn(async () => true), unplace: vi.fn(async () => true) };
const run = (port: CalendarPort, over: Partial<Parameters<typeof runSync>[0]> = {}) =>
  runSync({
    port,
    calendarId: "cal-1",
    cursor: "c0",
    links: [],
    wanted: [ONE],
    timeZone: ZONE,
    window: WINDOW,
    mover,
    ...over,
  });

describe("two-way sync run", () => {
  it("reads everything again when the calendar drops the cursor", async () => {
    const pullChanges = vi
      .fn()
      .mockRejectedValueOnce(new CalendarError("cursor-expired", "full read"))
      .mockResolvedValueOnce({ changes: [], cursor: "fresh" });
    const outcome = await run(fakePort({ pullChanges }));
    expect(pullChanges.mock.calls.map((call) => call[1])).toEqual(["c0", null]);
    expect(outcome.cursor).toBe("fresh");
  });

  it("starts over on a calendar made afresh", async () => {
    const outcome = await run(fakePort({ ensureCalendar: vi.fn(async () => "cal-2") }), {
      links: [link()],
    });
    expect(outcome.linkChanges[0]).toEqual({ todoItemId: 7, occursAt: null, remove: true });
    expect(outcome.linkChanges[1]).toMatchObject({ externalEventId: "new-ev" });
  });

  it("puts the app's version back when the to-do cannot be moved", async () => {
    const moved = {
      kind: "time" as const,
      start: "2026-12-15T05:30:00Z",
      end: "2026-12-15T06:30:00Z",
    };
    const port = fakePort({
      pullChanges: vi.fn(async () => ({
        changes: [{ id: "ev-7", removed: false as const, etag: "e2", when: moved }],
        cursor: "n",
      })),
    });
    const refused = { move: vi.fn(async () => false), unplace: vi.fn(async () => true) };
    await run(port, { links: [link()], mover: refused });
    expect(port.saveEvent).toHaveBeenCalledWith(
      "cal-1",
      { id: "ev-7", etag: "e2" },
      expect.anything(),
    );
  });

  it("stores the new ETag of an event changed only in the calendar", async () => {
    const when = outbound(ONE, ZONE).when;
    const port = fakePort({
      pullChanges: vi.fn(async () => ({
        changes: [{ id: "ev-7", removed: false as const, etag: "e2", when }],
        cursor: "n",
      })),
    });
    const outcome = await run(port, { links: [link()] });
    expect(port.saveEvent).not.toHaveBeenCalled();
    expect(outcome.linkChanges).toEqual([
      {
        todoItemId: 7,
        occursAt: null,
        externalEventId: "ev-7",
        etag: "e2",
        pushedHash: hashOf(ONE),
      },
    ]);
    expect(outcome.cursor).toBe("n");
  });

  it("stops at an outage, keeping the old cursor", async () => {
    const port = fakePort({
      saveEvent: vi.fn(async () => Promise.reject(new CalendarError("unavailable", "busy"))),
    });
    const outcome = await run(port);
    expect(outcome).toMatchObject({ incomplete: true, cursor: "c0", linkChanges: [] });
  });

  it("makes the event again when it vanished before an update", async () => {
    const saveEvent = vi
      .fn()
      .mockRejectedValueOnce(new CalendarError("missing", "gone"))
      .mockResolvedValueOnce({ id: "again", etag: "s2" });
    const outcome = await run(fakePort({ saveEvent }), {
      links: [link({ pushedHash: "0".repeat(64) })],
    });
    expect(saveEvent.mock.calls[1]?.[1]).toBeNull();
    expect(outcome.linkChanges[0]).toMatchObject({ externalEventId: "again", etag: "s2" });
  });
});
