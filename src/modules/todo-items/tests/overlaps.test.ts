import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { layoutDay } from "../planner";
import {
  OVERLAP_SHOWN_COLUMNS,
  OVERLAP_TONES,
  crowdedGroups,
  overlapBlockView,
  overlapNote,
} from "../overlaps";

const P = messages.todoItems.planner;
const DAY = "2026-11-18";
const e = (id: number, start: string, end: string, title = `Item ${id}`) => ({
  id,
  title,
  start: `${DAY}T${start}`,
  end: `${DAY}T${end}`,
});

const columnsOf = (placed: ReturnType<typeof layoutDay<ReturnType<typeof e>>>) =>
  Object.fromEntries(placed.map((p) => [p.entry.id, [p.column, p.columns]]));

describe("layoutDay with things at the same time", () => {
  it("puts three mutually overlapping blocks in three columns, each overlapping two others", () => {
    const placed = layoutDay(
      [e(1, "10:00", "11:00"), e(2, "10:00", "11:00"), e(3, "10:30", "11:30")],
      DAY,
    );
    expect(columnsOf(placed)).toEqual({ 1: [0, 3], 2: [1, 3], 3: [2, 3] });
    expect(placed.map((p) => p.overlaps)).toEqual([2, 2, 2]);
    expect(new Set(placed.map((p) => p.group)).size).toBe(1);
  });

  it("uses two columns for a chain A-B-C where A and C do not overlap", () => {
    const placed = layoutDay(
      [e(1, "09:00", "10:00"), e(2, "09:30", "10:30"), e(3, "10:00", "11:00")],
      DAY,
    );
    expect(columnsOf(placed)).toEqual({ 1: [0, 2], 2: [1, 2], 3: [0, 2] });
    const overlaps = Object.fromEntries(placed.map((p) => [p.entry.id, p.overlaps]));
    expect(overlaps).toEqual({ 1: 1, 2: 2, 3: 1 });
  });

  it("starts a new group once a block begins after every earlier one ended", () => {
    const placed = layoutDay([e(1, "09:00", "10:00"), e(2, "10:00", "11:00")], DAY);
    expect(placed.map((p) => [p.group, p.columns, p.overlaps])).toEqual([
      [0, 1, 0],
      [1, 1, 0],
    ]);
  });
});

describe("overlapBlockView", () => {
  it("gives a block alone in its time no tone and no badge", () => {
    const [only] = layoutDay([e(1, "09:00", "10:00", "Budget review")], DAY);
    expect(overlapBlockView(only!, "Budget review")).toEqual({
      shown: true,
      narrow: false,
      columns: 1,
      tone: null,
      badge: null,
      label: "Budget review, 09:00 to 10:00",
    });
  });

  it("gives each column its own tone, a position badge and a full name", () => {
    const placed = layoutDay(
      [e(1, "10:00", "11:00"), e(2, "10:00", "11:00"), e(3, "10:30", "11:30")],
      DAY,
    );
    const views = placed.map((p) => overlapBlockView(p, p.entry.title));
    expect(views.map((v) => v.badge)).toEqual(["1/3", "2/3", "3/3"]);
    expect(new Set(views.map((v) => v.tone)).size).toBe(3);
    expect(views.every((v) => v.tone && OVERLAP_TONES.includes(v.tone as never))).toBe(true);
    expect(views[0]!.label).toBe("Item 1, 10:00 to 11:00, overlaps 2 others");
    expect(views.every((v) => v.shown && !v.narrow)).toBe(true);
  });

  it("says one other in the singular", () => {
    const placed = layoutDay([e(1, "09:00", "10:00"), e(2, "09:30", "10:30")], DAY);
    expect(overlapBlockView(placed[0]!, "Stand-up").label).toBe(
      "Stand-up, 09:00 to 10:00, overlaps 1 other",
    );
  });
});

describe("the +N threshold", () => {
  const ids = Array.from({ length: OVERLAP_SHOWN_COLUMNS + 2 }, (_, i) => i + 1);
  const crowd = layoutDay(
    ids.map((id) => e(id, "10:00", "11:00")),
    DAY,
  );

  it(`shows ${OVERLAP_SHOWN_COLUMNS} columns side by side without folding`, () => {
    const placed = layoutDay(
      ids.slice(0, OVERLAP_SHOWN_COLUMNS).map((id) => e(id, "10:00", "11:00")),
      DAY,
    );
    expect(crowdedGroups(placed)).toEqual([]);
    expect(placed.every((p) => overlapBlockView(p, "x").shown)).toBe(true);
  });

  it("folds columns past the threshold behind one +N chip listing the whole group", () => {
    const views = crowd.map((p) => overlapBlockView(p, p.entry.title));
    expect(views.filter((v) => v.shown)).toHaveLength(OVERLAP_SHOWN_COLUMNS);
    expect(views.every((v) => v.narrow && v.columns === OVERLAP_SHOWN_COLUMNS)).toBe(true);
    const groups = crowdedGroups(crowd);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.hidden).toBe(2);
    expect(groups[0]!.entries.map((p) => p.entry.id)).toEqual(ids);
    expect(P.groupMore(groups[0]!.hidden)).toBe("+2");
  });
});

describe("overlapNote", () => {
  const at = (title: string, start: string, end: string) => ({
    title,
    start: `${DAY}T${start}`,
    end: `${DAY}T${end}`,
  });

  it("says nothing when nothing else is booked then", () => {
    expect(overlapNote([])).toBeNull();
  });

  it("names every overlap up to three", () => {
    expect(overlapNote([at("Budget review", "10:00", "11:00")])).toBe(
      "Also at this time: Budget review 10:00-11:00",
    );
  });

  it("names three, then counts the rest", () => {
    expect(
      overlapNote([
        at("A", "10:00", "11:00"),
        at("B", "10:15", "11:00"),
        at("C", "10:30", "11:00"),
        at("D", "10:45", "11:00"),
        at("E", "10:50", "11:00"),
      ]),
    ).toBe("Also at this time: A 10:00-11:00, B 10:15-11:00, C 10:30-11:00 and 2 more");
  });
});

describe("no schedule-conflict step is left", () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  }

  it("has no conflict title or conflict step anywhere in the app or its tests", () => {
    const needle = ["Schedule", "Conflict"].join(" ");
    const step = ["todo-calendar", "conflict"].join("-");
    const offenders = [...files("src"), ...files("e2e")].filter((file) => {
      const source = readFileSync(file, "utf8");
      return source.includes(needle) || source.includes(step);
    });
    expect(offenders).toEqual([]);
  });
});
