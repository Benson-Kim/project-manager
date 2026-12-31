import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { IcsEvent, IcsWhen } from "../ics";
import { CalendarError, type CalendarPort, type RemoteChange } from "../two-way/calendar-port";
import {
  type EventLink,
  eventKey,
  keyText,
  outbound,
  planSync,
  pushedHash,
  RESTORED_HASH,
  UNKNOWN_HASH,
} from "../two-way/sync-plan";
import { LINK_BATCH, type LinkChange, runSync } from "../two-way/sync-run";

const ZONE = "Asia/Kolkata";
const WINDOW = { from: "2026-12-01", to: "2027-03-01" };
const timed = (uid: string, start: string, end: string): IcsEvent => ({
  uid,
  title: "Review",
  when: { kind: "time", start, end },
  description: null,
  url: null,
});
const oneOff = timed("todo-7@modulus", "2026-12-14T09:00", "2026-12-14T10:00");
const dateOnly: IcsEvent = { ...oneOff, when: { kind: "day", day: "2026-12-14" } };
const repeating = timed("todo-9-20261214090000@modulus", "2026-12-14T09:00", "2026-12-14T10:00");
const LATER: IcsWhen = {
  kind: "time",
  start: "2026-12-20T05:30:00.000Z",
  end: "2026-12-20T06:30:00.000Z",
};

/** A link as the restore leaves it. */
const restored = (event: IcsEvent, externalEventId = "ev-7"): EventLink => ({
  ...eventKey(event.uid)!,
  externalEventId,
  etag: null,
  pushedHash: RESTORED_HASH,
});
const changed = (id: string, when: IcsWhen, etag = "e9"): RemoteChange => ({
  id,
  removed: false,
  etag,
  when,
});

function fakes(remote: RemoteChange[], full = true) {
  const links = new Map<string, LinkChange>();
  const port: CalendarPort = {
    ensureCalendar: vi.fn(async () => "cal-1"),
    pullChanges: vi.fn(async () => ({ changes: remote, cursor: "next", full })),
    readEvent: vi.fn(async (_calendar: string, id: string) => ({ id, removed: true as const })),
    createEvent: vi.fn(async () => ({ id: "made", etag: "s1" })),
    updateEvent: vi.fn(async (_calendar, existing) => ({ id: existing.id, etag: "s1" })),
    deleteEvent: vi.fn(async () => undefined),
  };
  const mover = { move: vi.fn(async () => true), unplace: vi.fn(async () => true) };
  const store = {
    setCalendar: vi.fn(async () => undefined),
    saveLinks: vi.fn(async (changes: readonly LinkChange[]) => {
      for (const change of changes) links.set(keyText(change), change);
    }),
  };
  return { port, mover, store, links };
}

const run = (
  { port, mover, store }: ReturnType<typeof fakes>,
  wanted: IcsEvent[],
  links: EventLink[],
  cursor: string | null = null,
) =>
  runSync({
    port,
    store,
    mover,
    calendarId: "cal-1",
    cursor,
    links,
    wanted,
    timeZone: ZONE,
    window: WINDOW,
  });

const stored = (change: LinkChange): EventLink => ({
  todoItemId: change.todoItemId,
  occursAt: change.occursAt,
  externalEventId: change.externalEventId!,
  etag: change.etag ?? null,
  pushedHash: change.pushedHash!,
});

describe("the first sync after a restore", () => {
  it("is marked with the value the restore script writes", () => {
    const script = readFileSync("db/restore/mark-calendar-links.sql", "utf8");
    expect(script).toContain(`PushedHash = REPLICATE('0', ${RESTORED_HASH.length})`);
    expect(RESTORED_HASH).toBe("0".repeat(64));
  });

  for (const [name, event] of [
    ["a one-off", oneOff],
    ["a date-only to-do", dateOnly],
    ["a repeating to-do", repeating],
  ] as const) {
    it(`writes the restored date over an event moved after the backup: ${name}`, async () => {
      const calendar = fakes([changed("ev-7", LATER)]);
      const outcome = await run(calendar, [event], [restored(event)]);
      expect(calendar.mover.move).not.toHaveBeenCalled();
      expect(calendar.port.updateEvent).toHaveBeenCalledWith(
        "cal-1",
        { id: "ev-7", etag: "e9" },
        outbound(event, ZONE),
      );
      expect(outcome.movedBack).toEqual([]);
    });

    it(`makes an event deleted after the backup again: ${name}`, async () => {
      const calendar = fakes([{ id: "ev-7", removed: true }]);
      const outcome = await run(calendar, [event], [restored(event)]);
      expect(calendar.mover.unplace).not.toHaveBeenCalled();
      expect(calendar.port.createEvent).toHaveBeenCalledTimes(1);
      expect(outcome.movedBack).toEqual([]);
    });

    it(`writes an unchanged event once and unmarks its link: ${name}`, async () => {
      const calendar = fakes([changed("ev-7", outbound(event, ZONE).when)]);
      const outcome = await run(calendar, [event], [restored(event)]);
      expect(calendar.port.updateEvent).toHaveBeenCalledTimes(1);
      expect([...calendar.links.values()][0]?.pushedHash).toBe(pushedHash(outbound(event, ZONE)));
      expect(outcome.movedBack).toEqual([]);
    });
  }

  it("lets the next sync move the to-do when the person moves the event", async () => {
    const first = fakes([changed("ev-7", outbound(oneOff, ZONE).when)]);
    await run(first, [oneOff], [restored(oneOff)]);
    const link = stored([...first.links.values()][0]!);
    const second = fakes([changed("ev-7", LATER, "e10")], false);
    await run(second, [oneOff], [link], "next");
    expect(second.mover.move).toHaveBeenCalledWith(
      { todoItemId: 7, occursAt: null },
      { kind: "time", start: "2026-12-20T11:00", end: "2026-12-20T12:00" },
    );
  });

  it("keeps the mark on the links an interrupted sync did not reach", async () => {
    const many = Array.from({ length: LINK_BATCH + 2 }, (_, i) =>
      timed(`todo-${i + 1}@modulus`, "2026-12-14T09:00", "2026-12-14T10:00"),
    );
    const links = many.map((event, i) => restored(event, `ev-${i + 1}`));
    const calendar = fakes(many.map((_, i) => changed(`ev-${i + 1}`, LATER)));
    let calls = 0;
    calendar.port.updateEvent = vi.fn(async (_calendar, existing) => {
      calls += 1;
      if (calls > 3) throw new CalendarError("busy", "busy");
      return { id: existing.id, etag: "s1" };
    });
    const outcome = await run(calendar, many, links);
    expect(outcome.cursor).toBeNull();
    expect([...calendar.links.values()].map((l) => l.todoItemId)).toEqual([1, 2, 3]);
    expect(calendar.mover.move).not.toHaveBeenCalled();
  });

  describe("an overdue to-do, of which only the date is read", () => {
    const link: EventLink = { ...restored(oneOff), overdue: oneOff.when };
    const plan = (overdueLink: EventLink, remote: RemoteChange[]) =>
      planSync({ wanted: [], links: [overdueLink], remote, timeZone: ZONE, window: WINDOW });

    it("is not moved to where the event went after the backup", async () => {
      const calendar = fakes([changed("ev-7", LATER)]);
      await run(calendar, [], [link]);
      expect(calendar.mover.move).not.toHaveBeenCalled();
      expect([...calendar.links.values()][0]).toMatchObject({
        etag: "e9",
        pushedHash: UNKNOWN_HASH,
      });
    });

    it("is unmarked even when its event was not listed, so a later move counts", () => {
      const first = plan(link, []);
      expect(first.relinks).toEqual([
        {
          key: { todoItemId: 7, occursAt: null },
          existing: { id: "ev-7", etag: null },
          pushedHash: UNKNOWN_HASH,
        },
      ]);
      const next = plan({ ...link, etag: "e9", pushedHash: UNKNOWN_HASH }, [
        changed("ev-7", LATER, "e10"),
      ]);
      expect(next.moves).toHaveLength(1);
    });

    it("forgets the link of an event deleted after the backup", () => {
      const result = plan(link, [{ id: "ev-7", removed: true }]);
      expect(result.forgets).toEqual([{ todoItemId: 7, occursAt: null }]);
      expect(result.moves).toEqual([]);
    });
  });
});
