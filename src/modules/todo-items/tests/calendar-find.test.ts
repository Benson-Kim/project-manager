import { describe, expect, it } from "vitest";
import type { CalendarEntry } from "../calendar";
import {
  FIND_START,
  calendarMatches,
  currentHiddenOn,
  dayMark,
  entryMark,
  entryMatches,
  findShortcutAction,
  stepMatch,
  type ShortcutKey,
} from "../calendar-find";
import type { CalendarTodo } from "../schemas/todo-recurrence";

const MONTH = "2026-11";

function entry(key: string, day: string, over: Partial<CalendarTodo> = {}): CalendarEntry {
  const todo: CalendarTodo = {
    todoItemId: 1,
    projectId: 2,
    projectName: "Bridge",
    title: "Inspect",
    startDate: day,
    dueDate: null,
    priority: null,
    status: "Not Started",
    assignee: null,
    assigneePersonId: null,
    noteLine: null,
    slot: null,
    rowVer: 1,
    actorAccess: "Manager",
    alertDay: null,
    rule: null,
    ...over,
  };
  return { key, todo, day, pushedFrom: null, time: null, status: null, occurrence: null };
}

const crowded = [
  entry("a", "2026-11-04", { title: "Pour slab" }),
  entry("b", "2026-11-04", { title: "Order rebar" }),
  entry("c", "2026-11-04", { title: "Site walk" }),
  entry("d", "2026-11-04", { title: "Rebar delivery" }),
  entry("e", "2026-11-04", { title: "Rebar check" }),
  entry("f", "2026-11-09", { title: "Rebar invoice" }),
];

describe("entryMatches", () => {
  it("matches the title, the note line and the assignee, ignoring case", () => {
    expect(entryMatches(entry("a", "2026-11-04", { title: "Pour SLAB" }), "slab")).toBe(true);
    expect(entryMatches(entry("a", "2026-11-04", { noteLine: "Call the Mason" }), "mason")).toBe(
      true,
    );
    expect(entryMatches(entry("a", "2026-11-04", { assignee: "Amina Otieno" }), "OTIENO")).toBe(
      true,
    );
  });

  it("matches nothing for a blank query or another word, and copes with a missing title", () => {
    const untitled = entry("a", "2026-11-04", { title: null });
    expect(entryMatches(untitled, "")).toBe(false);
    expect(entryMatches(untitled, "   ")).toBe(false);
    expect(entryMatches(untitled, "slab")).toBe(false);
    expect(entryMatches(entry("a", "2026-11-04"), "slab")).toBe(false);
  });

  it("reads the query literally", () => {
    expect(entryMatches(entry("a", "2026-11-04", { title: "Pay (phase 1)" }), "(phase")).toBe(true);
    expect(entryMatches(entry("a", "2026-11-04", { title: "Pay phase 1" }), "p.a")).toBe(false);
  });
});

describe("calendarMatches", () => {
  it("lists nothing when no entry matches", () => {
    const found = calendarMatches(crowded, "concrete", MONTH, 3);
    expect(found.list).toEqual([]);
    expect(found.days.size).toBe(0);
    expect(found.hiddenByDay.size).toBe(0);
  });

  it("keeps a match inside the entries a day shows as shown", () => {
    const found = calendarMatches(crowded, "slab", MONTH, 3);
    expect(found.list).toEqual([{ key: "a", day: "2026-11-04", hidden: false }]);
    expect(found.hiddenByDay.size).toBe(0);
  });

  it("marks a match behind +N more as hidden and counts them per day", () => {
    const found = calendarMatches(crowded, "rebar", MONTH, 3);
    expect(found.list.map((m) => [m.key, m.hidden])).toEqual([
      ["b", false],
      ["d", true],
      ["e", true],
      ["f", false],
    ]);
    expect(found.hiddenByDay.get("2026-11-04")).toBe(2);
    expect(found.hiddenByDay.has("2026-11-09")).toBe(false);
    expect([...found.days]).toEqual(["2026-11-04", "2026-11-09"]);
  });

  it("counts a match by its place among all the day's entries, not among the matches", () => {
    const found = calendarMatches(crowded, "site walk", MONTH, 2);
    expect(found.list).toEqual([{ key: "c", day: "2026-11-04", hidden: true }]);
  });

  it("ignores entries on days outside the shown month", () => {
    const spill = [entry("x", "2026-10-31", { title: "Rebar" }), ...crowded];
    expect(calendarMatches(spill, "rebar", MONTH, 3).keys.has("x")).toBe(false);
    expect(calendarMatches(spill, "rebar", "2026-10", 3).keys.has("x")).toBe(true);
  });
});

describe("stepMatch", () => {
  const found = calendarMatches(crowded, "rebar", MONTH, 3).list;

  it("stays at the start when there is nothing to step to", () => {
    expect(stepMatch({ index: 3, visited: true }, [], 1)).toEqual(FIND_START);
  });

  it("advances from a shown first match and wraps both ways", () => {
    const first = stepMatch(FIND_START, found, 1);
    expect(first).toEqual({ index: 1, visited: true });
    expect(stepMatch({ index: 3, visited: true }, found, 1).index).toBe(0);
    expect(stepMatch({ index: 0, visited: true }, found, -1).index).toBe(3);
  });

  it("stops on a hidden current match first, so stepping does not skip it", () => {
    const stopped = stepMatch({ index: 1, visited: false }, found, 1);
    expect(stopped).toEqual({ index: 1, visited: true });
    expect(stepMatch(stopped, found, 1).index).toBe(2);
    const hiddenFirst = calendarMatches(crowded, "site walk", MONTH, 2).list;
    expect(stepMatch(FIND_START, hiddenFirst, -1)).toEqual({ index: 0, visited: true });
    expect(stepMatch({ index: 0, visited: true }, hiddenFirst, -1).index).toBe(0);
  });

  it("keeps the index inside the list when matches have gone", () => {
    expect(stepMatch({ index: 9, visited: true }, found, -1).index).toBe(2);
  });
});

describe("marks", () => {
  const found = calendarMatches(crowded, "rebar", MONTH, 3);
  const cursor = { index: 1, visited: false };

  it("tells the current match from the others and from entries that do not match", () => {
    expect(entryMark(found, cursor, "d")).toBe("current");
    expect(entryMark(found, cursor, "e")).toBe("match");
    expect(entryMark(found, cursor, "a")).toBe("none");
  });

  it("marks the days that hold a match and the day of the current one", () => {
    expect(dayMark(found, cursor, "2026-11-04")).toBe("current");
    expect(dayMark(found, cursor, "2026-11-09")).toBe("match");
    expect(dayMark(found, cursor, "2026-11-10")).toBe("none");
  });

  it("says when the current match is one a day keeps behind +N more", () => {
    expect(currentHiddenOn(found, cursor, "2026-11-04")).toBe(true);
    expect(currentHiddenOn(found, cursor, "2026-11-09")).toBe(false);
    expect(currentHiddenOn(found, { index: 0, visited: true }, "2026-11-04")).toBe(false);
  });
});

describe("findShortcutAction", () => {
  const press = (over: Partial<ShortcutKey> = {}): ShortcutKey => ({
    key: "f",
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    inTextField: false,
    inFindBar: false,
    modalOpen: false,
    ...over,
  });

  it("opens the find bar on Ctrl+F and Cmd+F", () => {
    expect(findShortcutAction(press())).toBe("open");
    expect(findShortcutAction(press({ key: "F" }))).toBe("open");
    expect(findShortcutAction(press({ ctrlKey: false, metaKey: true }))).toBe("open");
  });

  it("focuses the bar again when it is already the focus", () => {
    expect(findShortcutAction(press({ inFindBar: true, inTextField: true }))).toBe("refocus");
  });

  it("leaves the browser's own find alone while a person is typing or a dialog is open", () => {
    expect(findShortcutAction(press({ inTextField: true }))).toBe("ignore");
    expect(findShortcutAction(press({ modalOpen: true }))).toBe("ignore");
  });

  it("ignores every other key", () => {
    expect(findShortcutAction(press({ key: "g" }))).toBe("ignore");
    expect(findShortcutAction(press({ ctrlKey: false }))).toBe("ignore");
    expect(findShortcutAction(press({ shiftKey: true }))).toBe("ignore");
    expect(findShortcutAction(press({ altKey: true }))).toBe("ignore");
  });
});
