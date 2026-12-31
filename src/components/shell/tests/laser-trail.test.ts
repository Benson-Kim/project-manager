import { describe, expect, it } from "vitest";
import { isLaserShortcut, litPoints, TRAIL_MS, trailSegments, unlessTouch } from "../laser-trail";

const point = (x: number, at: number) => ({ x, y: 0, at });

describe("the laser pointer's trail", () => {
  it("fades and then goes, so nothing is left behind", () => {
    const points = [point(0, 0), point(10, 100), point(20, 200)];
    const [older, newer] = trailSegments(points, 200);
    expect(newer!.strength).toBe(1);
    expect(older!.strength).toBeLessThan(1);
    expect(litPoints(points, 150 + TRAIL_MS)).toEqual([point(20, 200)]);
    expect(trailSegments(points, 200 + TRAIL_MS)).toEqual([]);
  });

  it("joins each lit point to the next", () => {
    const segments = trailSegments([point(0, 0), point(10, 10), point(20, 20)], 20);
    expect(segments.map(({ from, to }) => [from.x, to.x])).toEqual([
      [0, 10],
      [10, 20],
    ]);
  });
});

describe("isLaserShortcut", () => {
  const press = (over: Partial<Parameters<typeof isLaserShortcut>[0]> = {}) => ({
    code: "KeyL",
    altKey: true,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    defaultPrevented: false,
    ...over,
  });

  it("is Alt+L alone", () => {
    expect(isLaserShortcut(press())).toBe(true);
    expect(isLaserShortcut(press({ altKey: false }))).toBe(false);
    expect(isLaserShortcut(press({ code: "KeyK" }))).toBe(false);
  });

  it.each(["shiftKey", "ctrlKey", "metaKey", "repeat", "defaultPrevented"] as const)(
    "is not taken with %s",
    (flag) => expect(isLaserShortcut(press({ [flag]: true }))).toBe(false),
  );
});

describe("a pointer lost to a scroll", () => {
  it("keeps the dot for a finger and drops it for a mouse or pen", () => {
    let left = 0;
    const onLost = unlessTouch(() => left++);
    onLost({ pointerType: "touch" });
    expect(left).toBe(0);
    onLost({ pointerType: "mouse" });
    onLost({ pointerType: "pen" });
    expect(left).toBe(2);
  });
});
