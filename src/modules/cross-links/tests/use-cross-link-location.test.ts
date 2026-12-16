import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaveMessage } from "@/lib/cross-window";

const hookRuntime = vi.hoisted(() => {
  const hooks: unknown[] = [];
  const effects: { deps?: unknown[]; create: () => void | (() => void); cleanup?: () => void }[] =
    [];
  const depsChanged = (prev?: unknown[], next?: unknown[]) =>
    !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));
  let idx = 0;
  let onStateChange: (() => void) | null = null;
  let queued = false;

  const schedule = () => {
    if (onStateChange && !queued) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        onStateChange?.();
      });
    }
  };

  return {
    reset() {
      for (const eff of effects) eff.cleanup?.();
      hooks.length = 0;
      effects.length = 0;
      idx = 0;
      onStateChange = null;
      queued = false;
    },
    beginRender() {
      idx = 0;
    },
    setOnStateChange(cb: (() => void) | null) {
      onStateChange = cb;
    },
    flushEffects() {
      const pending = effects.splice(0);
      for (const eff of pending) {
        eff.cleanup?.();
        const cleanup = eff.create();
        eff.cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    },
    useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
      const slot = idx++;
      if (!(slot in hooks)) {
        hooks[slot] = typeof initial === "function" ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const prev = hooks[slot] as S;
        const resolved = typeof next === "function" ? (next as (p: S) => S)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hooks[slot] = resolved;
          schedule();
        }
      };
      return [hooks[slot] as S, setState];
    },
    useRef<T>(initial: T) {
      const slot = idx++;
      if (!(slot in hooks)) hooks[slot] = { current: initial };
      return hooks[slot] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]): T {
      const slot = idx++;
      const prev = hooks[slot] as { fn: T; deps?: unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) hooks[slot] = { fn, deps };
      return (hooks[slot] as { fn: T }).fn;
    },
    useMemo<T>(factory: () => T, deps?: unknown[]): T {
      const slot = idx++;
      const prev = hooks[slot] as { val: T; deps?: unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) hooks[slot] = { val: factory(), deps };
      return (hooks[slot] as { val: T }).val;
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
    unmount() {
      for (const h of hooks) {
        const rec = h as { cleanup?: () => void } | undefined;
        rec?.cleanup?.();
      }
      this.reset();
    },
  };
});

const savedListeners = vi.hoisted(() => new Set<(event: SaveMessage) => void>());

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: hookRuntime.useState,
    useRef: hookRuntime.useRef,
    useCallback: hookRuntime.useCallback,
    useMemo: hookRuntime.useMemo,
    useEffect: hookRuntime.useEffect,
  };
});

vi.mock("@/lib/cross-window", () => ({
  onOtherWindowSaved: (listener: (event: SaveMessage) => void) => {
    savedListeners.add(listener);
    return () => {
      savedListeners.delete(listener);
    };
  },
}));

import { useCrossLinkLocation } from "../components/use-cross-link-location";

function CrossLinkLocationHarness({
  containerRef,
  pathname,
  search,
  onRender,
}: {
  containerRef: { current: HTMLDivElement | null };
  pathname: string;
  search: string;
  onRender: (value: ReturnType<typeof useCrossLinkLocation>) => void;
}) {
  onRender(useCrossLinkLocation({ containerRef, pathname, search, stickies: null }));
  return null;
}

describe("useCrossLinkLocation (AUD-ARCH-H11 & AUD-ARCH-L2)", () => {
  let observedConfigs: Array<{
    options: MutationObserverInit;
    callback: MutationCallback;
    disconnected: boolean;
  }>;
  let fetchMock: ReturnType<typeof vi.fn>;
  let headingText: string;

  beforeEach(() => {
    hookRuntime.reset();
    savedListeners.clear();
    observedConfigs = [];
    headingText = "Initial Title";

    fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, data: { links: [], notes: [] } }),
    }));

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", { title: "App", body: {}, querySelector: () => null });
    vi.stubGlobal("window", {
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
      clearTimeout: () => undefined,
      requestAnimationFrame: (fn: FrameRequestCallback) => {
        fn(0);
        return 1;
      },
      cancelAnimationFrame: () => undefined,
    });
    vi.stubGlobal(
      "MutationObserver",
      class FakeObserver {
        private cb: MutationCallback;
        private entry: {
          options: MutationObserverInit;
          callback: MutationCallback;
          disconnected: boolean;
        } | null = null;
        constructor(cb: MutationCallback) {
          this.cb = cb;
        }
        observe(_root: unknown, options: MutationObserverInit) {
          this.entry = { options, callback: this.cb, disconnected: false };
          observedConfigs.push(this.entry);
        }
        disconnect() {
          if (this.entry) this.entry.disconnected = true;
        }
      },
    );
  });

  afterEach(() => {
    hookRuntime.unmount();
    vi.unstubAllGlobals();
  });

  function makeRoot() {
    return {
      querySelector(sel: string) {
        if (sel === "h1") return { textContent: headingText };
        return null;
      },
      querySelectorAll() {
        return [];
      },
    } as unknown as HTMLDivElement;
  }

  function mountLocation(initialPath: string) {
    let pathname = initialPath;
    let search = "";
    const containerRef = { current: makeRoot() };
    let state!: ReturnType<typeof useCrossLinkLocation>;

    const render = () => {
      hookRuntime.beginRender();
      CrossLinkLocationHarness({
        containerRef,
        pathname,
        search,
        onRender: (value) => {
          state = value;
        },
      });
      hookRuntime.flushEffects();
    };
    hookRuntime.setOnStateChange(render);
    render();

    return {
      current: () => state,
      navigate: async (nextPath: string, nextSearch = "") => {
        pathname = nextPath;
        search = nextSearch;
        render();
        await Promise.resolve();
        await Promise.resolve();
        render();
      },
      flush: async () => {
        for (let i = 0; i < 6; i++) await Promise.resolve();
        render();
      },
    };
  }

  it("resets loading to false when navigating to a non-cross-link route", async () => {
    const h = mountLocation("/projects/2/decisions");
    await h.flush();
    expect(h.current().loading).toBe(false);

    // Trigger an in-flight fetch on another cross-link route, then navigate to /settings mid-flight.
    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    await h.navigate("/projects/3/requirements");
    expect(h.current().loading).toBe(true);

    await h.navigate("/settings");
    expect(h.current().location).toBeNull();
    expect(h.current().loading).toBe(false);
  });

  it("enables characterData observation so direct <h1> text edits refresh fallbackLabel", async () => {
    const h = mountLocation("/projects/2/decisions");
    await h.flush();
    expect(h.current().fallbackLabel).toBe("Initial Title");

    const latestObserver = observedConfigs.filter((one) => one.options.characterData).at(-1)!;
    expect(latestObserver).toBeDefined();

    headingText = "Renamed Title";
    latestObserver.callback(
      [
        {
          type: "characterData",
          target: {
            parentElement: {
              closest: (sel: string) => (sel.includes("h1") ? {} : null),
            },
          } as unknown as Node,
        } as MutationRecord,
      ],
      {} as MutationObserver,
    );
    await h.flush();
    expect(h.current().fallbackLabel).toBe("Renamed Title");
  });

  it("refreshes stickies on cross-project commits while ignoring autosave events", async () => {
    const h = mountLocation("/projects/2/decisions");
    await h.flush();
    fetchMock.mockClear();

    for (const listener of savedListeners) {
      listener({ type: "saved", projectId: 99, moduleKey: "whiteboard", source: "autosave" });
    }
    await h.flush();
    expect(fetchMock).not.toHaveBeenCalled();

    // Commit saved in another project (e.g. Project 99 linking back to Project 2) MUST sync.
    for (const listener of savedListeners) {
      listener({ type: "saved", projectId: 99, moduleKey: "risks-issues", source: "commit" });
    }
    await h.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/cross-links/stickies?moduleKey=decisions&projectId=2",
    );
    void h;
  });
});
