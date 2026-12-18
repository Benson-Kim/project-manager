import { describe, expect, it } from "vitest";
import { fitActions, focusAfterFit } from "../row-actions-fit";

describe("fitActions", () => {
  const row = { more: 32, gap: 8 };
  const widths = [50, 70, 80]; // 216 with the gaps

  it("keeps every button when they fit, to the last pixel", () => {
    expect(fitActions(widths, { ...row, room: 216 })).toBe(3);
    expect(fitActions(widths, { ...row, room: 215.7 })).toBe(3);
  });

  it("moves the last ones out first, leaving room for ⋮", () => {
    expect(fitActions(widths, { ...row, room: 215 })).toBe(2); // 50 + 8 + 70 + 8 + 32 = 168
    expect(fitActions(widths, { ...row, room: 168 })).toBe(2);
    expect(fitActions(widths, { ...row, room: 167 })).toBe(1);
    expect(fitActions(widths, { ...row, room: 89 })).toBe(0);
    expect(fitActions(widths, { ...row, room: 10 })).toBe(0);
  });

  it("never shows ⋮ with nothing in it", () => {
    expect(fitActions([100], { more: 1, gap: 0, room: 99 })).toBe(0);
    expect(fitActions([], { ...row, room: 0 })).toBe(0);
  });

  it("keeps the order: a short last button does not jump ahead of a long one", () => {
    expect(fitActions([50, 200, 20], { ...row, room: 120 })).toBe(1);
  });
});

describe("focusAfterFit", () => {
  it("follows a focused button into ⋮", () => {
    expect(focusAfterFit(2, { before: 3, after: 2, total: 3 })).toBe("more");
    expect(focusAfterFit(1, { before: 3, after: 2, total: 3 })).toBeNull();
  });

  it("goes to the first button that comes out when ⋮ goes away", () => {
    expect(focusAfterFit("more", { before: 1, after: 3, total: 3 })).toBe(1);
    expect(focusAfterFit("more", { before: 1, after: 2, total: 3 })).toBeNull();
  });

  it("leaves the keyboard alone when it is elsewhere", () => {
    expect(focusAfterFit(null, { before: 3, after: 0, total: 3 })).toBeNull();
  });
});
