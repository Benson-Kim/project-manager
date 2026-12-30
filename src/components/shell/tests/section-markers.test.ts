import { describe, expect, it } from "vitest";
import {
  currentRun,
  groupMarkerState,
  markerState,
  parseSeen,
  serializeSeen,
  withSeen,
} from "../section-markers";

const scope = { run: "a", user: 3, day: "2026-05-04" };
const stored = serializeSeen(null, withSeen(parseSeen(null, scope), 7, "notes", 40));
const other = { ...scope, user: 4 };
const both = serializeSeen(stored, withSeen(parseSeen(stored, other), 7, "meetings", 50));

describe("markerState", () => {
  it.each([
    [false, 0, undefined, "empty"],
    [false, 9, 9, "empty"],
    [true, 0, undefined, "new"],
    [true, 40, 40, "seen"],
    [true, 0, 40, "seen"],
    [true, 41, 40, "changed"],
  ] as const)("content %s stamp %s seen %s is %s", (hasContent, stamp, seen, expected) => {
    expect(markerState({ hasContent, stamp }, seen)).toBe(expected);
  });
});

describe("groupMarkerState", () => {
  it("shows something to look at before anything else, then looked at, then empty", () => {
    expect(groupMarkerState(["empty", "seen", "changed"])).toBe("new");
    expect(groupMarkerState(["seen", "new"])).toBe("new");
    expect(groupMarkerState(["empty", "seen"])).toBe("seen");
    expect(groupMarkerState(["empty", "empty"])).toBe("empty");
    expect(groupMarkerState([])).toBeNull();
  });
});

describe("what was looked at", () => {
  it("is kept within the same run, person and day", () => {
    expect(parseSeen(stored, scope).seen["7"]).toEqual({ notes: 40 });
  });

  it.each([{ run: "b" }, { user: 4 }, { day: "2026-05-05" }])("is not read when %o", (change) => {
    expect(parseSeen(stored, { ...scope, ...change }).seen).toEqual({});
  });

  it("gives a second person none of the first person's marks and keeps them", () => {
    expect(parseSeen(stored, other).seen).toEqual({});
    expect(parseSeen(both, other).seen).toEqual({ "7": { meetings: 50 } });
    expect(parseSeen(both, scope).seen).toEqual({ "7": { notes: 40 } });
  });

  it.each([{ run: "b" }, { day: "2026-05-05" }])(
    "forgets everyone on a write after %o",
    (change) => {
      const later = serializeSeen(both, parseSeen(both, { ...scope, ...change }));
      expect(JSON.parse(later).users).toEqual({ "3": {} });
    },
  );

  it("stores ids, page names and times only", () => {
    expect(JSON.parse(both)).toEqual({
      run: "a",
      day: "2026-05-04",
      users: { "3": { "7": { notes: 40 } }, "4": { "7": { meetings: 50 } } },
    });
  });

  const head = '"run":"a","day":"2026-05-04"';
  it.each([
    "not json",
    "null",
    "[]",
    `{${head},"user":3,"seen":{"7":{"notes":40}}}`,
    `{${head},"users":1}`,
    `{${head},"users":{"3":[]}}`,
    `{${head},"users":{"3":{"7":null}}}`,
  ])("reads a stored value of %s as empty, and can write over it", (raw) => {
    expect(parseSeen(raw, scope).seen).toEqual({});
    const written = serializeSeen(raw, withSeen(parseSeen(raw, scope), 7, "notes", 40));
    expect(parseSeen(written, scope).seen).toEqual({ "7": { notes: 40 } });
  });
});

describe("currentRun", () => {
  function jar() {
    const written: string[] = [];
    let held = "other=1";
    return {
      written,
      get cookie() {
        return held;
      },
      set cookie(value: string) {
        written.push(value);
        held = `${held}; ${value.split(";")[0]}`;
      },
    };
  }

  it("makes one strict cookie with no expiry and then reuses it", () => {
    const cookies = jar();
    expect(currentRun(cookies, false, () => "r1")).toBe("r1");
    expect(currentRun(cookies, false, () => "r2")).toBe("r1");
    expect(cookies.written).toEqual(["pm-run=r1; path=/; samesite=strict"]);
  });

  it("marks the cookie Secure only over https", () => {
    const cookies = jar();
    currentRun(cookies, true, () => "r1");
    expect(cookies.written).toEqual(["pm-run=r1; path=/; samesite=strict; secure"]);
  });
});
