import { describe, expect, it } from "vitest";
import { BELL_TONES, bellTone } from "../alert-bell";

describe("bellTone", () => {
  it("is muted while nothing is set", () => {
    expect(bellTone(false, false)).toBe("idle");
  });

  it("takes the brand ink once an alert is set", () => {
    expect(bellTone(true, false)).toBe("set");
  });

  it("turns red once an alert has come due, set or not", () => {
    expect(bellTone(true, true)).toBe("missed");
    expect(bellTone(false, true)).toBe("missed");
  });

  it("gives a bell and its dot the same colour", () => {
    expect(BELL_TONES.set).toEqual({ ink: "text-accent", dot: "bg-accent" });
    expect(BELL_TONES.missed).toEqual({ ink: "text-danger", dot: "bg-danger" });
  });
});
