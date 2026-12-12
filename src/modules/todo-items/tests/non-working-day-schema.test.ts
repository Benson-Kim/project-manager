import { describe, expect, it } from "vitest";
import {
  createNonWorkingDaysInput,
  deleteNonWorkingDayInput,
  listNonWorkingDaysInput,
  nonWorkingDayRowSchema,
} from "../schemas/non-working-day";

const vacation = {
  kind: "vacation" as const,
  icon: "beach-umbrella" as const,
  dates: ["2026-12-24"],
};

describe("createNonWorkingDaysInput", () => {
  it("accepts a personal batch and sorts it, dropping a day picked twice", () => {
    const parsed = createNonWorkingDaysInput.parse({
      ...vacation,
      dates: ["2026-12-28", "2026-12-24", "2026-12-28"],
    });
    expect(parsed.dates).toEqual(["2026-12-24", "2026-12-28"]);
  });

  it("accepts a statutory holiday, which names no project because it is everyone's", () => {
    const parsed = createNonWorkingDaysInput.parse({
      ...vacation,
      kind: "holiday",
      icon: "sun",
    });
    expect(parsed.kind).toBe("holiday");
  });

  it("refuses a date that is not a real day", () => {
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, dates: ["2026-02-30"] })).toThrow();
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, dates: ["24/12/2026"] })).toThrow();
  });

  it("refuses no days at all, and more than the window holds", () => {
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, dates: [] })).toThrow();
    const many = Array.from(
      { length: 63 },
      (_, i) => `2026-${String((i % 12) + 1).padStart(2, "0")}-01`,
    );
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, dates: many })).toThrow();
  });

  it("refuses an unknown kind or mark", () => {
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, kind: "nap" })).toThrow();
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, icon: "rocket" })).toThrow();
  });

  it("trims a note to null and refuses markup in one", () => {
    expect(createNonWorkingDaysInput.parse({ ...vacation, note: "   " }).note).toBeNull();
    expect(createNonWorkingDaysInput.parse({ ...vacation }).note).toBeNull();
    expect(() => createNonWorkingDaysInput.parse({ ...vacation, note: "<b>away</b>" })).toThrow();
  });
});

describe("listNonWorkingDaysInput", () => {
  it("takes a window the calendar grid fits in", () => {
    const parsed = listNonWorkingDaysInput.parse({ from: "2026-12-01", to: "2026-12-31" });
    expect(parsed).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("refuses a window that ends before it starts", () => {
    expect(() => listNonWorkingDaysInput.parse({ from: "2026-12-31", to: "2026-12-01" })).toThrow();
  });

  it("refuses a stretch longer than the years the duration sums reach across", () => {
    expect(() => listNonWorkingDaysInput.parse({ from: "2026-01-01", to: "2029-12-31" })).toThrow();
    expect(listNonWorkingDaysInput.parse({ from: "2026-01-01", to: "2028-12-31" }).to).toBe(
      "2028-12-31",
    );
  });
});

describe("deleteNonWorkingDayInput", () => {
  it("takes the row version as a number, however the form sent it", () => {
    expect(deleteNonWorkingDayInput.parse({ nonWorkingDayId: 3, rowVer: "12" }).rowVer).toBe(12);
  });

  it("refuses an id that is not a row", () => {
    expect(() => deleteNonWorkingDayInput.parse({ nonWorkingDayId: 0, rowVer: 1 })).toThrow();
  });
});

describe("nonWorkingDayRowSchema", () => {
  const row = {
    NonWorkingDayId: 3,
    UserId: 7,
    Date: new Date(Date.UTC(2026, 11, 24)),
    DayKind: "vacation",
    Icon: "palm-tree",
    Note: "Away",
    RowVer: "41",
  };

  it("reads a DATE column back as the day it holds", () => {
    expect(nonWorkingDayRowSchema.parse(row)).toEqual({
      nonWorkingDayId: 3,
      userId: 7,
      scope: "own",
      personId: null,
      personName: null,
      canEdit: true,
      day: "2026-12-24",
      kind: "vacation",
      icon: "palm-tree",
      note: "Away",
      rowVer: 41,
    });
  });

  it("reads a date the driver gave as a string", () => {
    expect(nonWorkingDayRowSchema.parse({ ...row, Date: "2026-12-24T00:00:00.000Z" }).day).toBe(
      "2026-12-24",
    );
  });

  it("refuses a kind the app does not know", () => {
    expect(() => nonWorkingDayRowSchema.parse({ ...row, DayKind: "nap" })).toThrow();
  });
});
