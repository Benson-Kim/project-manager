import { describe, expect, it } from "vitest";
import { bandsInView, type LaneBand } from "../canvas/lane-bands";
import { NODE_HEIGHT } from "../canvas/layout";

const band = (cluster: string, top: number): LaneBand => ({
  cluster,
  name: cluster,
  top,
  bottom: top + NODE_HEIGHT,
  left: 0,
  right: 200,
});

const first = band("lane-1", 0);
const second = band("lane-2", 400);
const bands = [first, second];

describe("bandsInView", () => {
  it("draws only the lanes that still hold a card", () => {
    expect(bandsInView(bands, [{ x: 0, y: 0 }])).toEqual([first]);
    expect(bandsInView(bands, [{ x: 0, y: 400 }])).toEqual([second]);
  });

  it("draws every lane when every card is shown", () => {
    expect(
      bandsInView(bands, [
        { x: 0, y: 0 },
        { x: 120, y: 400 },
      ]),
    ).toEqual(bands);
  });

  it("draws no lane when nothing is shown", () => {
    expect(bandsInView(bands, [])).toEqual([]);
  });

  it("ignores a card that sits in no lane", () => {
    expect(bandsInView(bands, [{ x: 0, y: 5_000 }])).toEqual([]);
  });
});
