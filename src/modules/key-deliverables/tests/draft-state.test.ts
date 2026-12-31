import { describe, expect, it } from "vitest";
import {
  draftFrom,
  draftRefused,
  draftSent,
  draftServed,
  draftToSend,
} from "../components/draft-state";

const typed = { ...draftFrom("Old", 1), draft: "Mine" };
const sent = draftSent(typed);

describe("a box whose save was refused", () => {
  it("puts the typed text back, over what it started from", () => {
    const back = draftRefused(draftServed(sent, "Old", 1, false), "Mine", typed.opened, false);
    expect(back).toEqual({ draft: "Mine", opened: { value: "Old", rowVer: 1 }, refused: true });
  });

  it("is not replaced by a newer stored value", () => {
    const back = draftRefused(sent, "Mine", typed.opened, false);
    expect(draftServed(back, "Theirs", 2, false)).toBe(back);
  });

  it("leaves text typed since alone", () => {
    const again = { ...sent, draft: "Mine again" };
    expect(draftRefused(again, "Mine", typed.opened, true).draft).toBe("Mine again");
  });

  it("is sent again only when asked or retyped", () => {
    const back = draftRefused(sent, "Mine", typed.opened, false);
    expect(draftToSend(back, "Old", false, false)).toBe(false);
    expect(draftToSend(back, "Old", false, true)).toBe(true);
    expect(draftToSend(back, "Old", true, false)).toBe(true);
    expect(draftToSend(back, "Mine", true, true)).toBe(false);
  });
});

describe("a box left alone", () => {
  it("takes a newer value unless it has focus", () => {
    const rest = draftFrom("Old", 1);
    expect(draftServed(rest, "New", 2, false)).toEqual(draftFrom("New", 2));
    expect(draftServed(rest, "New", 2, true)).toBe(rest);
  });

  it("sends nothing when nothing was typed, even after a newer value arrived", () => {
    expect(draftToSend(draftFrom("Old", 1), "New", false, false)).toBe(false);
    expect(draftToSend(draftFrom("Old", 1), "New", false, true)).toBe(false);
  });
});
