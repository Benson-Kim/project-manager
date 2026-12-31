import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import type { IcsEvent } from "../ics";
import { type CalendarPort, CalendarError } from "../two-way/calendar-port";
import { type EventLink, eventKey, outbound, planSync, pushedHash } from "../two-way/sync-plan";
import { LINK_BATCH, type LinkChange, newEventKey, runSync } from "../two-way/sync-run";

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
      links: [link({ pushedHash: hashOf({ ...ONE, title: "Earlier title" }) })],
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

  it("leaves an overdue to-do's event in the calendar, where it can still be moved or deleted", () => {
    const overdue = [link({ overdue: ONE.when })];
    const quiet = plan({ wanted: [], links: overdue });
    expect([...quiet.deletes, ...quiet.forgets, ...quiet.moves]).toEqual([]);

    const when = {
      kind: "time" as const,
      start: "2026-12-15T05:30:00Z",
      end: "2026-12-15T06:30:00Z",
    };
    const moved = plan({
      wanted: [],
      links: overdue,
      remote: [{ id: "ev-7", removed: false, etag: "e2", when }],
    });
    expect(moved.moves).toMatchObject([
      { when: { start: "2026-12-15T11:00" }, existing: { etag: "e2" }, restore: null },
    ]);
    const onlyNotes = plan({
      wanted: [],
      links: overdue,
      remote: [{ id: "ev-7", removed: false, etag: "e2", when: outbound(ONE, ZONE).when }],
    });
    expect(onlyNotes.moves).toEqual([]);
    expect(onlyNotes.relinks).toMatchObject([{ existing: { id: "ev-7", etag: "e2" } }]);
    const deleted = plan({
      wanted: [],
      links: overdue,
      remote: [{ id: "ev-7", removed: true }],
    });
    expect(deleted.forgets).toEqual([{ todoItemId: 7, occursAt: null }]);
  });
});

function fakePort(over: Partial<CalendarPort> = {}): CalendarPort {
  return {
    ensureCalendar: vi.fn(async () => "cal-1"),
    pullChanges: vi.fn(async () => ({ changes: [], cursor: "next", full: false })),
    readEvent: vi.fn(async () => null),
    createEvent: vi.fn(async () => ({ id: "new-ev", etag: "s1" })),
    updateEvent: vi.fn(async (_id, existing) => ({ id: existing.id, etag: "s1" })),
    deleteEvent: vi.fn(async () => undefined),
    ...over,
  };
}
const mover = { move: vi.fn(async () => true), unplace: vi.fn(async () => true) };
function fakeStore(refusedTodo?: number) {
  const saved: LinkChange[] = [];
  return {
    saved,
    setCalendar: vi.fn(async () => undefined),
    saveLinks: vi.fn(async (changes: readonly LinkChange[]) => {
      if (changes.some((change) => change.todoItemId === refusedTodo))
        throw new AppError("VALIDATION", "A to-do is gone");
      saved.push(...changes);
    }),
  };
}
const run = (port: CalendarPort, over: Partial<Parameters<typeof runSync>[0]> = {}) =>
  runSync({
    port,
    store: fakeStore(),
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
      .mockResolvedValueOnce({ changes: [], cursor: "fresh", full: true });
    const outcome = await run(fakePort({ pullChanges }));
    expect(pullChanges.mock.calls.map((call) => call[1])).toEqual(["c0", null]);
    expect(outcome.cursor).toBe("fresh");
  });

  it("starts over on a calendar made afresh", async () => {
    const store = fakeStore();
    const port = fakePort({ ensureCalendar: vi.fn(async () => "cal-2") });
    await run(port, { links: [link()], store });
    expect(store.setCalendar).toHaveBeenCalledWith("cal-2");
    expect(store.setCalendar.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(port.createEvent).mock.invocationCallOrder[0]!,
    );
    expect(port.pullChanges).toHaveBeenCalledWith("cal-2", null, WINDOW);
    expect(store.saved).toMatchObject([{ todoItemId: 7, externalEventId: "new-ev" }]);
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
        full: false,
      })),
    });
    const refused = { move: vi.fn(async () => false), unplace: vi.fn(async () => true) };
    await run(port, { links: [link()], mover: refused });
    expect(port.updateEvent).toHaveBeenCalledWith(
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
        full: false,
      })),
    });
    const store = fakeStore();
    const outcome = await run(port, { links: [link()], store });
    expect(port.createEvent).not.toHaveBeenCalled();
    expect(port.updateEvent).not.toHaveBeenCalled();
    expect(store.saved).toEqual([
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
      createEvent: vi.fn(async () => Promise.reject(new CalendarError("unreachable", "offline"))),
    });
    const outcome = await run(port);
    expect(outcome).toMatchObject({
      stoppedBy: { kind: "unreachable" },
      cursor: "c0",
      progressed: false,
    });
  });

  it("makes the event again when it vanished before an update", async () => {
    const store = fakeStore();
    const port = fakePort({
      updateEvent: vi.fn(async () => Promise.reject(new CalendarError("missing", "gone"))),
      createEvent: vi.fn(async () => ({ id: "again", etag: "s2" })),
    });
    await run(port, { links: [link({ pushedHash: "0".repeat(64) })], store });
    expect(store.saved).toMatchObject([{ externalEventId: "again", etag: "s2" }]);
  });

  it("asks for the same event each time, and for another in another calendar or occurrence", () => {
    const key = { todoItemId: 7, occursAt: null };
    expect(newEventKey("cal-1", key)).toBe(newEventKey("cal-1", { ...key }));
    expect(newEventKey("cal-1", key)).toMatch(/^[0-9a-f]{64}$/);
    expect(newEventKey("cal-2", key)).not.toBe(newEventKey("cal-1", key));
    expect(newEventKey("cal-1", { ...key, occursAt: "2026-12-14T09:00:00" })).not.toBe(
      newEventKey("cal-1", key),
    );
  });

  it("looks for an event made by a run cut short only when the calendar holds one it does not know", async () => {
    const when = outbound(ONE, ZONE).when;
    const stranger = { id: "ev-x", removed: false as const, etag: "e1", when };
    for (const [changes, mayExist] of [
      [[], false],
      [[stranger], true],
    ] as const) {
      const port = fakePort({
        pullChanges: vi.fn(async () => ({ changes: [...changes], cursor: "n", full: false })),
      });
      await run(port);
      expect(vi.mocked(port.createEvent).mock.calls[0]?.[2]).toEqual({
        key: newEventKey("cal-1", { todoItemId: 7, occursAt: null }),
        mayExist,
      });
    }
  });

  const many = Array.from({ length: LINK_BATCH + 5 }, (_, i) =>
    timed(`todo-${i + 1}@modulus`, "2026-12-14T09:00", "2026-12-14T10:00"),
  );

  it("keeps the links made before something unexpected ends the run", async () => {
    const store = fakeStore();
    const createEvent = vi.fn(async () => {
      if (createEvent.mock.calls.length > LINK_BATCH + 2) throw new Error("connection lost");
      return { id: `ev-${createEvent.mock.calls.length}`, etag: null };
    });
    await expect(run(fakePort({ createEvent }), { wanted: many, store })).rejects.toThrow(
      "connection lost",
    );
    expect(store.saveLinks).toHaveBeenCalledTimes(2);
    expect(store.saved).toHaveLength(LINK_BATCH + 2);
  });

  it("loses only the link of a to-do that vanished, and takes its new event out again", async () => {
    const store = fakeStore(3);
    const port = fakePort({
      createEvent: vi.fn(async (_id, _event, { key }) => ({ id: key, etag: null })),
    });
    const outcome = await run(port, { wanted: many, store });
    expect(store.saved).toHaveLength(many.length - 1);
    expect(port.deleteEvent).toHaveBeenCalledTimes(1);
    expect(port.deleteEvent).toHaveBeenCalledWith("cal-1", {
      id: newEventKey("cal-1", { todoItemId: 3, occursAt: null }),
      etag: null,
    });
    expect(outcome).toMatchObject({ stoppedBy: null, cursor: "next" });
  });

  it("never takes a database outage for a to-do that vanished", async () => {
    const store = fakeStore();
    store.saveLinks.mockRejectedValue(new Error("database down"));
    const port = fakePort();
    await expect(run(port, { store })).rejects.toThrow("database down");
    expect(port.deleteEvent).not.toHaveBeenCalled();
  });

  describe("after a full read, which names no deletion", () => {
    const fullRead = vi.fn(async () => ({ changes: [], cursor: "n", full: true }));

    it("notices an event deleted in the calendar", async () => {
      const port = fakePort({
        pullChanges: fullRead,
        readEvent: vi.fn(async (_calendarId: string, id: string) => ({
          id,
          removed: true as const,
        })),
      });
      const unplace = vi.fn(async () => true);
      await run(port, { links: [link()], mover: { ...mover, unplace } });
      expect(port.readEvent).toHaveBeenCalledWith("cal-1", "ev-7");
      expect(unplace).toHaveBeenCalledWith({ todoItemId: 7, occursAt: null });
    });

    it("leaves an event alone that is there but could not be read", async () => {
      const unplace = vi.fn(async () => true);
      const store = fakeStore();
      const port = fakePort({ pullChanges: fullRead });
      await run(port, { links: [link()], mover: { ...mover, unplace }, store });
      expect(unplace).not.toHaveBeenCalled();
      expect(store.saved).toEqual([]);
    });

    it("asks only about events that should be there, and never after reading changes", async () => {
      const old = link({ todoItemId: 8, occursAt: "2026-11-01T09:00:00", externalEventId: "ev-8" });
      const full = fakePort({ pullChanges: fullRead });
      await run(full, { links: [old], wanted: [] });
      expect(full.readEvent).not.toHaveBeenCalled();
      const delta = fakePort();
      await run(delta, { links: [link()] });
      expect(delta.readEvent).not.toHaveBeenCalled();
    });
  });
});
