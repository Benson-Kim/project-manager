import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVisibleIntervalController } from "@/lib/hooks/use-visible-interval";

describe("the desktop's calendar sync timer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs in a hidden window, waits out a lost network and syncs when it is back", () => {
    const run = vi.fn();
    let online = true;
    const timer = createVisibleIntervalController(
      run,
      1_000,
      { pauseWhenHidden: false, runOnResume: true },
      { isVisible: () => false, isOnline: () => online },
    );
    timer.sync();
    vi.advanceTimersByTime(2_000);
    expect(run).toHaveBeenCalledTimes(2);

    online = false;
    timer.sync();
    vi.advanceTimersByTime(5_000);
    expect(run).toHaveBeenCalledTimes(2);

    online = true;
    timer.sync();
    expect(run).toHaveBeenCalledTimes(3);
    timer.dispose();
  });

  it("is what the sync timer asks for", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/calendar-sync/components/calendar-auto-sync.tsx"),
      "utf8",
    );
    expect(source).toMatch(
      /useVisibleInterval\(run, EVERY_MS, \{ pauseWhenHidden: false, runOnResume: true \}\)/,
    );
  });
});
