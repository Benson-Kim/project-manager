import { describe, expect, it } from "vitest";
import {
  adoptSaved,
  editRowVer,
  followServed,
  followStored,
  mayRefill,
  sameBy,
  sameText,
} from "@/lib/edit-row-version";

const same = sameBy((row: { name: string; due: Date | null }) => [row.name, row.due]);
const opened = { name: "Plan", due: new Date("2026-03-01") as Date | null, rowVer: 5 };

describe("editRowVer", () => {
  it("adopts a newer version when the edited fields are as they were", () => {
    const moved = { ...opened, due: new Date("2026-03-01"), rowVer: 9 };
    expect(editRowVer(opened, moved, same)).toBe(9);
  });

  it("keeps the opened version when someone else changed an edited field", () => {
    expect(editRowVer(opened, { ...opened, name: "Scope", rowVer: 9 }, same)).toBe(5);
    expect(editRowVer(opened, { ...opened, due: null, rowVer: 9 }, same)).toBe(5);
  });

  it("keeps the opened version when the row is gone", () => {
    expect(editRowVer(opened, undefined, same)).toBe(5);
  });

  it("reads either spelling of the version, and a row that had none", () => {
    expect(editRowVer({ RowVer: 1 }, { RowVer: 2 }, () => true)).toBe(2);
    expect(
      editRowVer<{ rowVer: number | null }>({ rowVer: null }, { rowVer: 7 }, () => false),
    ).toBeNull();
  });
});

describe("followStored", () => {
  const started = { rowVer: 5, value: "Old" };

  it("moves on while nothing typed would overwrite", () => {
    expect(followStored(started, { rowVer: 9, value: "Theirs" }, "Old").rowVer).toBe(9);
    expect(followStored(started, { rowVer: 9, value: "Mine" }, "Mine").rowVer).toBe(9);
    expect(followStored(started, { rowVer: 9, value: "Old" }, "Mine").rowVer).toBe(9);
  });

  it("keeps the start when someone else changed what is being typed over", () => {
    expect(followStored(started, { rowVer: 9, value: "Theirs" }, "Mine")).toBe(started);
  });
});

describe("sameText", () => {
  it("ignores the spaces the server trims", () => {
    expect(sameText({ rowVer: 1, value: "Plan " }, { rowVer: 2, value: "Plan" })).toBe(true);
    expect(sameText({ rowVer: 1, value: "Plan" }, { rowVer: 2, value: "Scope" })).toBe(false);
  });
});

describe("followServed", () => {
  const held = { rowVer: 5, value: "mine" };

  it("moves to a newer version that shows what is held", () => {
    expect(followServed(held, { rowVer: 9, value: "mine" }).rowVer).toBe(9);
  });

  it("keeps what is held when someone else changed it", () => {
    expect(followServed(held, { rowVer: 9, value: "theirs" })).toBe(held);
    expect(followServed(held, { rowVer: 9, value: "theirs" }, "edited")).toBe(held);
  });

  it("moves to theirs once the reader is shown it", () => {
    expect(followServed(held, { rowVer: 9, value: "theirs" }, "theirs").rowVer).toBe(9);
  });

  it("never goes back to a page read before the last save", () => {
    expect(followServed(held, { rowVer: 4, value: "mine" })).toBe(held);
  });
});

describe("mayRefill", () => {
  it("refills fields typed in and then put back, and never ones still edited", () => {
    expect(mayRefill(["Mine", 1], ["Theirs", 1], ["Mine", 1])).toBe(true);
    expect(mayRefill(["Mine", 1], ["Theirs", 1], ["Theirs", 1])).toBe(true);
    expect(mayRefill(["Mine", 1], ["Theirs", 1], ["Typing", 1])).toBe(false);
  });
});

describe("adoptSaved: a field that stays open over its own saves", () => {
  const started = { rowVer: 1, value: "Old" };
  const first = { rowVer: 2, value: "A" };

  it("starts from the last save, though more was typed while the page was read back", () => {
    let held = adoptSaved(started, null, null);
    held = adoptSaved(held, first, null);
    held = followStored(held, { rowVer: 2, value: "Old" }, "B");
    expect(held.rowVer).toBe(2);
    const second = { rowVer: 3, value: "B" };
    held = adoptSaved(held, second, first);
    held = followStored(held, { rowVer: 3, value: "A" }, "C");
    expect(held).toBe(second);
  });

  it("takes a save once, and still refuses someone else's rename", () => {
    let held = adoptSaved(started, first, null);
    held = followStored(held, { rowVer: 9, value: "Theirs" }, "B");
    held = adoptSaved(held, first, first);
    expect(held.rowVer).toBe(2);
  });
});
