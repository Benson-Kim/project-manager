import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVisibleIntervalController } from "@/lib/hooks/use-visible-interval";

describe("to-do alarms while the app is hidden", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const hidden = { isVisible: () => false, isOnline: () => true };

  it("keeps ticking in a hidden window when asked to", () => {
    const tick = vi.fn();
    const timer = createVisibleIntervalController(tick, 1_000, { pauseWhenHidden: false }, hidden);
    timer.sync();
    vi.advanceTimersByTime(3_000);
    expect(tick).toHaveBeenCalledTimes(3);
    timer.dispose();
  });

  it("still pauses a hidden window by default", () => {
    const tick = vi.fn();
    const timer = createVisibleIntervalController(tick, 1_000, {}, hidden);
    timer.sync();
    vi.advanceTimersByTime(3_000);
    expect(tick).not.toHaveBeenCalled();
    timer.dispose();
  });

  it("keeps ticking with no network when asked to", () => {
    const tick = vi.fn();
    const timer = createVisibleIntervalController(
      tick,
      1_000,
      { pauseWhenHidden: false, pauseOnOffline: false },
      { isVisible: () => false, isOnline: () => false },
    );
    timer.sync();
    vi.advanceTimersByTime(3_000);
    expect(tick).toHaveBeenCalledTimes(3);
    timer.dispose();
  });

  it("is what the alarm poller asks for", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/todo-items/components/use-alert-poller.ts"),
      "utf8",
    );
    expect(source).toMatch(/useVisibleInterval\(poll,[\s\S]*?pauseWhenHidden: false/);
    expect(source).toMatch(/useVisibleInterval\(poll,[\s\S]*?pauseOnOffline: false/);
  });
});
