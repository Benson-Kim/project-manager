import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hookRuntime = vi.hoisted(() => {
  const hooks: unknown[] = [];
  const effects: { deps?: unknown[]; create: () => void | (() => void); cleanup?: () => void }[] =
    [];
  const depsChanged = (prev?: unknown[], next?: unknown[]) =>
    !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));
  let idx = 0;

  return {
    reset() {
      for (const eff of effects) eff.cleanup?.();
      hooks.length = 0;
      effects.length = 0;
      idx = 0;
    },
    beginRender() {
      idx = 0;
    },
    flushEffects() {
      const pending = effects.splice(0);
      for (const eff of pending) {
        eff.cleanup?.();
        const cleanup = eff.create();
        eff.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    },
    unmount() {
      for (const h of hooks) {
        const rec = h as { cleanup?: () => void } | undefined;
        rec?.cleanup?.();
      }
      this.reset();
    },
    useRef<T>(initial: T) {
      const slot = idx++;
      if (!(slot in hooks)) hooks[slot] = { current: initial };
      return hooks[slot] as { current: T };
    },
    useEffect(create: () => void | (() => void), deps?: unknown[]) {
      const slot = idx++;
      const prev = hooks[slot] as
        { deps?: unknown[]; cleanup?: () => void; initialized: boolean } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hooks[slot] = { deps, cleanup: prev?.cleanup, initialized: true };
        effects.push({
          deps,
          cleanup: prev?.cleanup,
          create: () => {
            const c = create();
            const entry = hooks[slot] as { cleanup?: () => void };
            entry.cleanup = typeof c === "function" ? c : undefined;
            return c;
          },
        });
      }
    },
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: hookRuntime.useRef,
    useEffect: hookRuntime.useEffect,
  };
});

import {
  createVisibleIntervalController,
  useVisibleInterval,
  type UseVisibleIntervalOptions,
} from "../use-visible-interval";

describe("createVisibleIntervalController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ticks while visible and online, pauses when hidden, and resumes when visible", () => {
    let visible = true;
    const tick = vi.fn();
    const ctrl = createVisibleIntervalController(
      tick,
      1_000,
      { pauseOnOffline: true, runOnResume: false },
      { isVisible: () => visible, isOnline: () => true },
    );

    ctrl.sync();
    expect(ctrl.isRunning()).toBe(true);
    vi.advanceTimersByTime(2_500);
    expect(tick).toHaveBeenCalledTimes(2);

    visible = false;
    ctrl.sync();
    expect(ctrl.isRunning()).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(2);

    visible = true;
    ctrl.sync();
    expect(ctrl.isRunning()).toBe(true);
    expect(tick).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_000);
    expect(tick).toHaveBeenCalledTimes(3);

    ctrl.dispose();
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("pauses while offline and fires immediately on reconnect when runOnResume is true", () => {
    let online = true;
    const tick = vi.fn();
    const ctrl = createVisibleIntervalController(
      tick,
      1_000,
      { pauseOnOffline: true, runOnResume: true },
      { isVisible: () => true, isOnline: () => online },
    );

    ctrl.sync();
    vi.advanceTimersByTime(1_000);
    expect(tick).toHaveBeenCalledTimes(1);

    online = false;
    ctrl.sync();
    expect(ctrl.isRunning()).toBe(false);
    vi.advanceTimersByTime(3_000);
    expect(tick).toHaveBeenCalledTimes(1);

    online = true;
    ctrl.sync();
    expect(tick).toHaveBeenCalledTimes(2);
    ctrl.dispose();
  });

  it("stays idle when disabled or intervalMs <= 0", () => {
    const tick = vi.fn();
    const disabled = createVisibleIntervalController(
      tick,
      1_000,
      { enabled: false },
      { isVisible: () => true, isOnline: () => true },
    );
    disabled.sync();
    expect(disabled.isRunning()).toBe(false);

    const zero = createVisibleIntervalController(
      tick,
      0,
      { enabled: true },
      { isVisible: () => true, isOnline: () => true },
    );
    zero.sync();
    expect(zero.isRunning()).toBe(false);
  });
});

function VisibleIntervalHarness({
  tick,
  intervalMs,
  opts,
}: {
  tick: () => void;
  intervalMs: number;
  opts: UseVisibleIntervalOptions;
}) {
  useVisibleInterval(tick, intervalMs, opts);
  return null;
}

describe("useVisibleInterval hook runtime (AUD-ARCH-M7)", () => {
  let docListeners: Map<string, Set<EventListener>>;
  let winListeners: Map<string, Set<EventListener>>;
  let visibilityState: "visible" | "hidden";
  let onLine: boolean;

  beforeEach(() => {
    hookRuntime.reset();
    vi.useFakeTimers();
    docListeners = new Map();
    winListeners = new Map();
    visibilityState = "visible";
    onLine = true;

    vi.stubGlobal("document", {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, fn: EventListener) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        docListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: EventListener) => {
        const set = winListeners.get(type) ?? new Set();
        set.add(fn);
        winListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        winListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal("navigator", {
      get onLine() {
        return onLine;
      },
    });
  });

  afterEach(() => {
    hookRuntime.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("wires document visibilitychange and window online/offline listeners and cleans up on unmount", () => {
    const tick = vi.fn();
    let opts: UseVisibleIntervalOptions = { enabled: true, runOnResume: true };
    const render = () => {
      hookRuntime.beginRender();
      VisibleIntervalHarness({ tick, intervalMs: 1_000, opts });
      hookRuntime.flushEffects();
    };
    render();

    vi.advanceTimersByTime(2_100);
    expect(tick).toHaveBeenCalledTimes(2);

    // Hide tab -> pauses interval.
    visibilityState = "hidden";
    for (const fn of docListeners.get("visibilitychange") ?? []) fn(new Event("visibilitychange"));
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(2);

    // Show tab -> fires immediately because runOnResume is true.
    visibilityState = "visible";
    for (const fn of docListeners.get("visibilitychange") ?? []) fn(new Event("visibilitychange"));
    expect(tick).toHaveBeenCalledTimes(3);

    // Go offline -> pauses, come back online -> resumes and fires.
    onLine = false;
    for (const fn of winListeners.get("offline") ?? []) fn(new Event("offline"));
    vi.advanceTimersByTime(3_000);
    expect(tick).toHaveBeenCalledTimes(3);

    onLine = true;
    for (const fn of winListeners.get("online") ?? []) fn(new Event("online"));
    expect(tick).toHaveBeenCalledTimes(4);

    // Disabling tears down listeners cleanly.
    opts = { enabled: false, runOnResume: true };
    render();
    expect(docListeners.get("visibilitychange")?.size ?? 0).toBe(0);
    expect(winListeners.get("online")?.size ?? 0).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(tick).toHaveBeenCalledTimes(4);
  });
});
