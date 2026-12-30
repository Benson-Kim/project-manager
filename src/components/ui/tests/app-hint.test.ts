import { describe, expect, it } from "vitest";
import { appHintPlacement } from "../app-hint";

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe("app hint placement", () => {
  const vw = 1280;
  const vh = 800;

  it("sits centred under its target, 6 px below it", () => {
    // target centre 300; bubble 120 wide -> left 240; below = 100 + 20 + 6 = 126.
    expect(appHintPlacement(box(270, 100, 60, 20), 120, 32, vw, vh)).toEqual({
      left: 240,
      top: 126,
    });
  });

  it("moves inside the window at the right edge", () => {
    // target hard against the right; centred bubble would overflow, so it shifts to 8 px from the edge.
    const { left } = appHintPlacement(box(1240, 100, 40, 20), 160, 32, vw, vh);
    expect(left + 160).toBe(vw - 8);
  });

  it("moves inside the window at the left edge", () => {
    const { left } = appHintPlacement(box(0, 100, 40, 20), 160, 32, vw, vh);
    expect(left).toBe(8);
  });

  it("flips above the target when the bubble would fall off the bottom", () => {
    // target near the bottom: below (780 + 6 + 40) overflows vh-8, and there is room above.
    const { top } = appHintPlacement(box(270, 760, 60, 20), 120, 40, vw, vh);
    expect(top).toBe(760 - 6 - 40);
  });

  it("stays below when there is no room above either", () => {
    // tall bubble, target near the top: above does not fit, so it stays below.
    const { top } = appHintPlacement(box(270, 10, 60, 20), 120, 40, vw, 60);
    expect(top).toBe(10 + 20 + 6);
  });
});
