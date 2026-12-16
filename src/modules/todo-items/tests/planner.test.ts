import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  edgeGrabbed,
  fromMinutes,
  gripHeight,
  layoutDay,
  minutesToPx,
  moveSlot,
  plannerRepeats,
  plannerStartFor,
  plannerWindow,
  pxToMinutes,
  resizeSlot,
  shiftWindow,
  slotOf,
  slotText,
  snapMinutes,
  toMinutes,
  typedSlot,
  retireHeld,
  withHeld,
} from "../planner";
import {
  createPlannerEntryInput,
  scheduleTodoItemInput,
  slotProblem,
  slotProblemMessage,
  unscheduleTodoItemInput,
} from "../schemas/todo-schedule";
import { messages } from "@/lib/messages";
import { calendarEntries } from "../calendar";
import type { RecurrenceRule } from "../recurrence";
import type { CalendarTodo } from "../schemas/todo-recurrence";

const t = messages.todoItems.planner;

describe("plannerWindow", () => {
  it("shows three days from ?days=", () => {
    expect(plannerWindow("2026-12-30", "2026-11-18")).toEqual({
      days: ["2026-12-30", "2026-12-31", "2027-01-01"],
      from: "2026-12-30",
      to: "2027-01-01",
    });
  });

  it("falls back to today for a missing or invalid value", () => {
    expect(plannerWindow(undefined, "2026-11-18").from).toBe("2026-11-18");
    expect(plannerWindow("2026-02-30", "2026-11-18").from).toBe("2026-11-18");
    expect(plannerWindow("tomorrow", "2026-11-18").from).toBe("2026-11-18");
  });

  it("moves by three days", () => {
    expect(shiftWindow("2026-11-18", 1)).toBe("2026-11-21");
    expect(shiftWindow("2026-03-01", -1)).toBe("2026-02-26");
  });
});

describe("minutes", () => {
  it("snaps to 15 minutes within the day", () => {
    expect(snapMinutes(487)).toBe(480);
    expect(snapMinutes(488)).toBe(495);
    expect(snapMinutes(-20)).toBe(0);
    expect(snapMinutes(1500)).toBe(1440);
  });

  it("maps wall clock to minutes and back, 1440 being the next midnight", () => {
    expect(toMinutes("2026-11-18T08:42", "2026-11-18")).toBe(522);
    expect(toMinutes("2026-11-19T00:00", "2026-11-18")).toBe(1440);
    expect(fromMinutes("2026-11-18", 522)).toBe("2026-11-18T08:42");
    expect(fromMinutes("2026-11-30", 1440)).toBe("2026-12-01T00:00");
  });

  it("maps minutes to pixels and back", () => {
    expect(pxToMinutes(minutesToPx(510))).toBe(510);
  });
});

describe("moveSlot and resizeSlot", () => {
  const exact = { start: "2026-11-18T08:30", end: "2026-11-18T08:42" };

  it("keeps the length and snaps the start", () => {
    expect(moveSlot(exact, "2026-11-20", 607)).toEqual({
      start: "2026-11-20T10:00",
      end: "2026-11-20T10:12",
    });
  });

  it("keeps a moved slot within the day", () => {
    const hour = { start: "2026-11-18T09:00", end: "2026-11-18T10:00" };
    expect(moveSlot(hour, "2026-11-18", 1430)).toEqual({
      start: "2026-11-18T23:00",
      end: "2026-11-19T00:00",
    });
  });

  it("snaps the end, at least one slot long and by midnight", () => {
    expect(resizeSlot(exact, 700).end).toBe("2026-11-18T11:45");
    expect(resizeSlot(exact, 400).end).toBe("2026-11-18T08:45");
    expect(resizeSlot(exact, 2000).end).toBe("2026-11-19T00:00");
  });
});

describe("an overnight slot on the grid", () => {
  const night = { start: "2026-11-18T23:45", end: "2026-11-19T01:00" };

  it("has a part on each of its days, its end on the second", () => {
    expect(layoutDay([night], "2026-11-17")).toEqual([]);
    expect(layoutDay([night], "2026-11-18")[0]).toMatchObject({
      top: 1425,
      bottom: 1440,
      ends: false,
    });
    expect(layoutDay([night], "2026-11-19")[0]).toMatchObject({ top: 0, bottom: 60, ends: true });
    expect(layoutDay([night], "2026-11-20")).toEqual([]);
  });

  it("keeps its length when moved, across midnight or clear of it", () => {
    expect(moveSlot(night, "2026-11-20", 1410)).toEqual({
      start: "2026-11-20T23:30",
      end: "2026-11-21T00:45",
    });
    expect(moveSlot(night, "2026-11-20", 600).end).toBe("2026-11-20T11:15");
  });

  it("stretches on the second day, back over midnight, and under a day long", () => {
    expect(resizeSlot(night, 1530).end).toBe("2026-11-19T01:30");
    expect(resizeSlot(night, 1440).end).toBe("2026-11-19T00:00");
    expect(resizeSlot(night, 9000).end).toBe("2026-11-19T23:30");
  });

  it("is grabbed by its edge on the day it ends", () => {
    const block = { id: 1, ...night };
    expect(edgeGrabbed([block], "2026-11-19", 62)?.id).toBe(1);
    expect(edgeGrabbed([block], "2026-11-18", 1440)).toBeUndefined();
  });
});

describe("typedSlot", () => {
  it("allows exact minutes and reads an end of 00:00 as midnight", () => {
    expect(typedSlot("2026-11-18", "08:30", "08:42")).toEqual({
      ...{ start: "2026-11-18T08:30", end: "2026-11-18T08:42" },
      problem: null,
    });
    expect(typedSlot("2026-11-18", "23:00", "00:00").end).toBe("2026-11-19T00:00");
    expect(typedSlot("2026-11-18", "15:00", "15:00").problem).toBe("order");
  });

  it("reads an end the start has passed as the next day's", () => {
    expect(typedSlot("2026-11-18", "23:45", "01:00")).toEqual({
      ...{ start: "2026-11-18T23:45", end: "2026-11-19T01:00" },
      problem: null,
    });
  });

  it("says an overnight end is the next day's", () => {
    const night = { start: "2026-11-18T23:45", end: "2026-11-19T01:00" };
    expect(slotText(night)).toBe("2026-11-18 23:45-01:00 next day");
  });

  it("formats the marker text", () => {
    expect(slotText({ start: "2026-11-18T14:00", end: "2026-11-18T15:00" })).toBe(
      "2026-11-18 14:00-15:00",
    );
  });
});

describe("layoutDay", () => {
  const e = (id: number, start: string, end: string) => ({
    id,
    start: `2026-11-18T${start}`,
    end: start > end ? `2026-11-19T${end}` : `2026-11-18T${end}`,
  });

  it("puts overlapping entries side by side and leaves the others full width", () => {
    const placed = layoutDay(
      [
        e(1, "09:00", "10:00"),
        e(2, "09:30", "11:00"),
        e(3, "10:00", "10:30"),
        e(4, "12:00", "13:00"),
        { id: 5, start: "2026-11-19T09:00", end: "2026-11-19T10:00" },
      ],
      "2026-11-18",
    );
    const by = Object.fromEntries(placed.map((p) => [p.entry.id, [p.column, p.columns]]));
    expect(by).toEqual({ 1: [0, 2], 2: [1, 2], 3: [0, 2], 4: [0, 1] });
    expect(placed.find((p) => p.entry.id === 2)).toMatchObject({ top: 570, bottom: 660 });
  });

  it("places an entry ending at midnight", () => {
    expect(layoutDay([e(1, "23:00", "00:00")], "2026-11-18")[0].bottom).toBe(1440);
  });
});

describe("edgeGrabbed", () => {
  const day = "2026-11-18";
  const block = (id: number, start: string, end: string) => ({
    id,
    start: `${day}T${start}`,
    end: `${day}T${end}`,
  });
  const blocks = [block(1, "09:00", "10:00"), block(2, "11:00", "11:30")];

  it("grabs the block a press has just missed below its edge", () => {
    expect(edgeGrabbed(blocks, day, 605)?.id).toBe(1);
  });

  it("leaves a press inside a block to the block itself", () => {
    expect(edgeGrabbed(blocks, day, 595)).toBeUndefined();
  });

  it("leaves the open grid alone", () => {
    expect(edgeGrabbed(blocks, day, 630)).toBeUndefined();
  });

  it("grabs the nearer edge where two blocks end together", () => {
    const pair = [block(1, "09:00", "10:00"), block(2, "09:30", "10:05")];
    expect(edgeGrabbed(pair, day, 606)?.id).toBe(2);
  });

  it("ignores a block on another day", () => {
    expect(
      edgeGrabbed([{ id: 1, start: "2026-11-19T09:00", end: "2026-11-19T10:00" }], day, 605),
    ).toBeUndefined();
  });
});

describe("gripHeight", () => {
  it("gives a tall enough block a strip worth aiming at", () => {
    expect(gripHeight(120)).toBe(12);
  });

  it("never takes more than a third of a short block", () => {
    expect(gripHeight(18)).toBe(6);
  });

  it("keeps a strip on the shortest block there is", () => {
    expect(gripHeight(9)).toBe(4);
  });
});

describe("planner inputs", () => {
  const slot = { todoItemId: 7, start: "2026-11-18T14:00", end: "2026-11-18T15:00", rowVer: 3 };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-17T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("refuses a start before the user's current minute, on start", () => {
    vi.setSystemTime(new Date("2026-11-18T12:00:00Z"));
    const localNow = "2026-11-18T14:01:00";
    const early = scheduleTodoItemInput.safeParse({ ...slot, localNow });
    expect(early.error?.issues[0]).toMatchObject({
      path: ["start"],
      message: "14:00 on 2026-11-18 has passed. Pick a time from now on.",
    });
    expect(t.past("14:00", "2026-11-18")).toBe(early.error?.issues[0]?.message);
    expect(
      scheduleTodoItemInput.safeParse({ ...slot, localNow: "2026-11-18T14:00:59" }).success,
    ).toBe(true);
    expect(
      createPlannerEntryInput.safeParse({ title: "a", start: slot.start, end: slot.end, localNow })
        .success,
    ).toBe(false);
  });

  it("lets a booking that has already started keep its start", () => {
    vi.setSystemTime(new Date("2026-11-18T12:00:00Z"));
    const localNow = "2026-11-18T14:30:00";
    expect(
      scheduleTodoItemInput.safeParse({
        ...slot,
        end: "2026-11-18T16:00",
        startWas: slot.start,
        localNow,
      }).success,
    ).toBe(true);
    expect(
      scheduleTodoItemInput.safeParse({
        ...slot,
        start: "2026-11-18T14:15",
        startWas: slot.start,
        localNow,
      }).success,
    ).toBe(false);
  });

  it("reject extra keys", () => {
    expect(scheduleTodoItemInput.safeParse({ ...slot, projectId: 1 }).success).toBe(false);
    expect(
      unscheduleTodoItemInput.safeParse({ todoItemId: 7, rowVer: 3, start: "x" }).success,
    ).toBe(false);
    expect(
      createPlannerEntryInput.safeParse({ title: "a", start: slot.start, end: slot.end, status: 1 })
        .success,
    ).toBe(false);
  });

  it("rejects 24:00 and accepts the next day's 00:00 as an end", () => {
    expect(scheduleTodoItemInput.safeParse({ ...slot, end: "2026-11-18T24:00" }).success).toBe(
      false,
    );
    expect(scheduleTodoItemInput.safeParse({ ...slot, end: "2026-11-19T00:00" }).success).toBe(
      true,
    );
  });

  it("reports order and length problems on end", () => {
    const order = scheduleTodoItemInput.safeParse({ ...slot, end: "2026-11-18T13:00" });
    const late = scheduleTodoItemInput.safeParse({ ...slot, end: "2026-11-20T00:15" });
    expect(order.error?.issues[0]).toMatchObject({ path: ["end"], message: t.order });
    expect(late.error?.issues[0]).toMatchObject({ path: ["end"], message: t.length });
  });

  it("creates a typed entry with a trimmed title", () => {
    const parsed = createPlannerEntryInput.parse({
      title: "  Meeting with Sam ",
      start: slot.start,
      end: slot.end,
    });
    expect(parsed.title).toBe("Meeting with Sam");
    expect(
      createPlannerEntryInput.safeParse({ title: " ", start: slot.start, end: slot.end }).success,
    ).toBe(false);
  });
});

describe("slotOf", () => {
  it("reads a placed to-do's wall-clock slot and its marker text", () => {
    const slot = slotOf(new Date("2026-11-19T08:30:00Z"), new Date("2026-11-19T08:42:00Z"));
    expect(slot).toEqual({ start: "2026-11-19T08:30", end: "2026-11-19T08:42" });
    expect(slotText(slot!)).toBe("2026-11-19 08:30-08:42");
  });

  it("is null for a to-do that is not on the planner", () => {
    expect(slotOf(null, null)).toBeNull();
    expect(slotOf(new Date("2026-11-19T08:30:00Z"), null)).toBeNull();
  });
});

describe("plannerRepeats", () => {
  const window = { from: "2026-11-04", to: "2026-11-06" };
  const daily: RecurrenceRule = {
    unit: "Day",
    every: 1,
    startTime: null,
    weekdays: null,
    monthMode: null,
    ordinal: null,
    weekday: null,
    endsOn: null,
    endsAfter: null,
  };
  const series: CalendarTodo = {
    todoItemId: 5,
    projectId: 2,
    projectName: "Bridge",
    title: "Inspect",
    startDate: "2026-11-04",
    dueDate: null,
    priority: null,
    status: "Not Started",
    assignee: null,
    assigneePersonId: null,
    noteLine: null,
    slot: { start: "2026-11-04T09:00", end: "2026-11-04T10:30" },
    rowVer: 9,
    actorAccess: "Manager",
    rule: daily,
    alertDay: null,
  };
  const repeats = (todo: CalendarTodo, skipped: string[] = []) =>
    plannerRepeats(
      calendarEntries(
        [todo],
        skipped.map((occursAt) => ({
          todoOccurrenceId: 1,
          todoItemId: todo.todoItemId,
          occursAt,
          status: null,
          movedTo: null,
          isSkipped: true,
          rowVer: 3,
        })),
        window,
        "2026-11-04",
      ).entries,
    );

  it("repeats a booked series' time on each later day, read-only and keyed by occurrence", () => {
    expect(repeats(series).map((b) => [b.start, b.end, b.occursAt])).toEqual([
      ["2026-11-05T09:00", "2026-11-05T10:30", "2026-11-05T00:00:00"],
      ["2026-11-06T09:00", "2026-11-06T10:30", "2026-11-06T00:00:00"],
    ]);
  });

  it("leaves out skipped days and series that are not booked", () => {
    expect(repeats(series, ["2026-11-05T00:00:00"]).map((b) => b.start)).toEqual([
      "2026-11-06T09:00",
    ]);
    expect(repeats({ ...series, slot: null })).toEqual([]);
    expect(repeats({ ...series, rule: null })).toEqual([]);
  });

  it("starts an hourly repeat at the hour it falls on, past midnight when it is booked that long", () => {
    const hourly = {
      ...series,
      rule: { ...daily, unit: "Hour" as const, every: 8, startTime: "07:00" },
    };
    expect(
      repeats(hourly)
        .filter((b) => b.start.startsWith("2026-11-05"))
        .map((b) => [b.start, b.end]),
    ).toEqual([
      ["2026-11-05T07:00", "2026-11-05T08:30"],
      ["2026-11-05T15:00", "2026-11-05T16:30"],
      ["2026-11-05T23:00", "2026-11-06T00:30"],
    ]);
  });

  it("keeps an hourly series' other repeats on the booked day", () => {
    const hourly = {
      ...series,
      slot: { start: "2026-11-04T07:00", end: "2026-11-04T08:30" },
      rule: { ...daily, unit: "Hour" as const, every: 8, startTime: "07:00" },
    };
    expect(
      repeats(hourly)
        .filter((b) => b.start.startsWith("2026-11-04"))
        .map((b) => b.start),
    ).toEqual(["2026-11-04T15:00", "2026-11-04T23:00"]);
  });
});

describe("plannerStartFor", () => {
  it("opens on today in the current month, else on the month's 1st", () => {
    expect(plannerStartFor("2026-12", "2026-12-03")).toBe("2026-12-03");
    expect(plannerStartFor("2027-01", "2026-12-03")).toBe("2027-01-01");
    expect(plannerStartFor("2026-11", "2026-12-03")).toBe("2026-11-01");
  });
});

describe("slotProblem", () => {
  const clock = { now: "2026-11-18T10:00" };

  it("refuses a start even a minute in the past, but not the current minute", () => {
    expect(slotProblem("2026-11-18T09:59", "2026-11-18T11:00", clock)).toBe("past");
    expect(slotProblem("2026-11-17T23:00", "2026-11-18T00:00", clock)).toBe("past");
    expect(slotProblem("2026-11-18T10:00", "2026-11-18T11:00", clock)).toBeNull();
  });

  it("keeps the stored start, and only checks order and midnight without a clock", () => {
    expect(
      slotProblem("2026-11-18T09:00", "2026-11-18T11:00", {
        ...clock,
        startWas: "2026-11-18T09:00",
      }),
    ).toBeNull();
    expect(slotProblem("2026-11-18T09:00", "2026-11-18T11:00")).toBeNull();
    expect(slotProblem("2026-11-18T09:00", "2026-11-18T08:00", clock)).toBe("order");
  });
});

describe("withHeld", () => {
  const block = (todoItemId: number) => ({ todoItemId, start: "2026-11-18T09:00" });
  const entries = [block(1)];

  it("adds a dropped to-do while its booking is unconfirmed", () => {
    expect(withHeld(entries, [{ todoItemId: 2, rowVer: 4 }], [{ entry: block(2) }])).toEqual([
      block(1),
      block(2),
    ]);
  });

  it("drops it once the planner's own entries carry it", () => {
    const moved = { todoItemId: 1, start: "2026-11-18T10:00" };
    expect(withHeld(entries, [], [{ entry: moved }])).toEqual([block(1)]);
  });

  it("lets a confirmed booking go once the to-do list has caught up", () => {
    const held = [{ entry: block(2), until: 5 }];
    expect(withHeld(entries, [{ todoItemId: 2, rowVer: 4 }], held)).toEqual([block(1), block(2)]);
    expect(withHeld(entries, [{ todoItemId: 2, rowVer: 5 }], held)).toEqual([block(1)]);
  });

  it("keeps a block typed straight into a slot, which the to-do list never offered", () => {
    expect(withHeld(entries, [], [{ entry: block(2), until: 5 }])).toEqual([block(1), block(2)]);
  });
});

describe("retireHeld", () => {
  const block = (todoItemId: number) => ({ todoItemId, start: "2026-11-18T09:00" });

  it("lets go of a block the planner's own entries now carry", () => {
    const held = { 2: { entry: block(2), until: 5 } };
    expect(retireHeld([block(1), block(2)], [], held)).toEqual({});
  });

  it("lets go of a confirmed block once the to-do list carries it at that version", () => {
    const held = { 2: { entry: block(2), until: 5 } };
    expect(retireHeld([block(1)], [{ todoItemId: 2, rowVer: 5 }], held)).toEqual({});
  });

  it("keeps a confirmed block while the lists are still behind it", () => {
    const held = { 2: { entry: block(2), until: 5 } };
    expect(retireHeld([block(1)], [{ todoItemId: 2, rowVer: 4 }], held)).toBe(held);
  });

  it("keeps a block the entries have not reached yet, and the map it was in", () => {
    const held = { 2: { entry: block(2), until: 5 } };
    expect(retireHeld([block(1)], [], held)).toBe(held);
  });

  it("keeps a block whose booking has not come back yet", () => {
    const held = { 2: { entry: block(2) } };
    expect(retireHeld([block(1)], [], held)).toBe(held);
  });

  it("leaves a block gone for good once the entries have carried it", () => {
    // Someone else deleting the to-do takes it out of the entries and out of the unplaced list
    // at once. Were it still held, that absence would read as a save on its way and put a
    // deleted task back on the grid.
    const held = { 2: { entry: block(2), until: 5 } };
    const after = retireHeld([block(2)], [], held);
    expect(withHeld([block(1)], [], Object.values(after))).toEqual([block(1)]);
  });

  it("lets every block go when the grid moves to another project", () => {
    // Before the carrying refresh arrives, a block missing from both lists reads the same as one
    // whose booking is still in flight, so waiting for the lists can never tell them apart: the
    // block came back on a grid it does not belong to. The scope change has to say so.
    const held = { 2: { entry: block(2), until: 5 } };
    const moved = retireHeld([], [], held, { scopeChanged: true });
    expect(moved).toEqual({});
    expect(withHeld([block(3)], [], Object.values(moved))).toEqual([block(3)]);
  });

  it("keeps the same held blocks it was given when there are none to let go of", () => {
    const none = {};
    expect(retireHeld([], [], none, { scopeChanged: true })).toBe(none);
  });

  it("does not put a block back on a grid that has moved to another project", () => {
    // Choosing another project leaves the block out of both lists, which used to read as a
    // refresh still in flight; the block was reinstated under a project it has nothing to do with.
    const carried = retireHeld([block(1), block(2)], [], { 2: { entry: block(2), until: 5 } });
    expect(withHeld([block(3)], [], Object.values(carried))).toEqual([block(3)]);
  });
});

describe("slotProblemMessage", () => {
  it("says which time has passed", () => {
    expect(slotProblemMessage("past", "2026-12-09T11:00")).toBe(
      "11:00 on 2026-12-09 has passed. Pick a time from now on.",
    );
  });

  it("keeps the other problems' wording", () => {
    expect(slotProblemMessage("order", "2026-12-09T11:00")).toBe(messages.todoItems.planner.order);
    expect(slotProblemMessage("length", "2026-12-09T23:00")).toBe(
      messages.todoItems.planner.length,
    );
  });
});
