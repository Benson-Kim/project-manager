import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/action";
import { createSerialQueue } from "@/lib/serial-queue";

const hookRuntime = vi.hoisted(() => {
  const hooks: unknown[] = [];
  const effects: { deps?: unknown[]; create: () => void | (() => void); cleanup?: () => void }[] =
    [];
  const depsChanged = (prev?: unknown[], next?: unknown[]) =>
    !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));
  let idx = 0;
  let onStateChange: (() => void) | null = null;
  let queued = false;
  let insideCommit = false;
  let dirtyInCommit = false;

  const schedule = () => {
    if (insideCommit) {
      dirtyInCommit = true;
      return;
    }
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
      insideCommit = false;
      dirtyInCommit = false;
    },
    beginRender() {
      idx = 0;
    },
    setCommitActive(active: boolean) {
      insideCommit = active;
      if (active) dirtyInCommit = false;
    },
    consumeDirtyInCommit() {
      const d = dirtyInCommit;
      dirtyInCommit = false;
      return d;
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

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: hookRuntime.useState,
    useRef: hookRuntime.useRef,
    useCallback: hookRuntime.useCallback,
    useEffect: hookRuntime.useEffect,
  };
});

import { useSerializedSave, type UseSerializedSaveOptions } from "../use-serialized-save";

function SerializedSaveHarness<T>({
  options,
  onRender,
}: {
  options: UseSerializedSaveOptions<T>;
  onRender: (value: ReturnType<typeof useSerializedSave<T>>) => void;
}) {
  onRender(useSerializedSave(options));
  return null;
}

function mountSerializedSave<T>(initialOptions: UseSerializedSaveOptions<T>) {
  let options = initialOptions;
  let latest!: ReturnType<typeof useSerializedSave<T>>;
  const runPass = () => {
    hookRuntime.beginRender();
    SerializedSaveHarness({
      options,
      onRender: (value) => {
        latest = value;
      },
    });
    hookRuntime.flushEffects();
  };
  const render = () => {
    hookRuntime.setCommitActive(true);
    try {
      for (let pass = 0; pass < 8; pass++) {
        runPass();
        if (!hookRuntime.consumeDirtyInCommit()) break;
      }
    } finally {
      hookRuntime.setCommitActive(false);
    }
  };
  hookRuntime.setOnStateChange(render);
  render();
  return {
    current: () => latest,
    rerender: (next: Partial<UseSerializedSaveOptions<T>>) => {
      options = { ...options, ...next };
      render();
    },
    flush: async () => {
      await Promise.resolve();
      await Promise.resolve();
      render();
    },
    unmount: () => hookRuntime.unmount(),
  };
}

describe("createSerialQueue", () => {
  it("runs concurrent tasks strictly in FIFO order", async () => {
    const queue = createSerialQueue();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = queue.run(async () => {
      order.push("start-1");
      await firstGate;
      order.push("end-1");
      return 1;
    });
    const p2 = queue.run(async () => {
      order.push("start-2");
      order.push("end-2");
      return 2;
    });

    expect(queue.isBusy()).toBe(true);
    releaseFirst();
    await expect(Promise.all([p1, p2])).resolves.toEqual([1, 2]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
    expect(queue.isBusy()).toBe(false);
  });

  it("releases the queue cleanly when a task throws so subsequent tasks never deadlock", async () => {
    const queue = createSerialQueue();
    await expect(
      queue.run(async () => {
        throw new Error("network reset");
      }),
    ).rejects.toThrow("network reset");

    expect(queue.isBusy()).toBe(false);
    await expect(queue.run(async () => "recovered")).resolves.toBe("recovered");
    expect(queue.isBusy()).toBe(false);
  });
});

describe("useSerializedSave state machine (AUD-ARCH-H8)", () => {
  let listeners: Map<string, Set<EventListener>>;

  beforeEach(() => {
    hookRuntime.reset();
    vi.useFakeTimers();
    listeners = new Map();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: EventListener) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    hookRuntime.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps status 'unsaved' and beforeunload active when V2 arrives while V1 is in flight", async () => {
    let resolveV1!: (r: ActionResult<{ RowVer: number }>) => void;
    const persist = vi
      .fn<(val: { step: number }, rowVer: number) => Promise<ActionResult<{ RowVer: number }>>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveV1 = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: true, data: { RowVer: 3 } });
    const onSaved = vi.fn();

    const h = mountSerializedSave({
      initialRowVer: 1,
      value: { step: 0 },
      enabled: true,
      maxJsonLength: 1000,
      autosaveMs: 500,
      persist,
      onSaved,
    });

    expect(h.current().status).toBe("saved");
    h.rerender({ value: { step: 1 } });
    expect(h.current().status).toBe("unsaved");
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(1);

    // Start saving V1 immediately.
    const savingV1 = h.current().saveNow({ step: 1 });
    await h.flush();
    expect(h.current().status).toBe("saving");

    // V2 arrives while V1 is in flight (debounce not yet elapsed).
    h.rerender({ value: { step: 2 } });

    // Resolve V1 before V2 debounce fires: must NOT prematurely mark "saved"!
    resolveV1({ ok: true, data: { RowVer: 2 } });
    await savingV1;
    await h.flush();

    expect(h.current().status).toBe("unsaved");
    expect(h.current().rowVer()).toBe(2);
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(1);

    // Once V2 debounce fires and succeeds, status settles to "saved" and clears beforeunload.
    await vi.advanceTimersByTimeAsync(500);
    await h.flush();
    expect(persist).toHaveBeenNthCalledWith(2, { step: 2 }, 2);
    expect(h.current().status).toBe("saved");
    expect(h.current().rowVer()).toBe(3);
    expect(onSaved).toHaveBeenCalledTimes(2);
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);
  });

  it("resets 'unsaved' back to 'saved' and removes beforeunload when A -> B -> A undo occurs", async () => {
    const persist = vi.fn().mockResolvedValue({ ok: true, data: { RowVer: 2 } });
    const h = mountSerializedSave({
      initialRowVer: 1,
      value: { text: "A" },
      enabled: true,
      maxJsonLength: 1000,
      autosaveMs: 500,
      persist,
    });

    h.rerender({ value: { text: "B" } });
    expect(h.current().status).toBe("unsaved");
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(1);

    // Revert back to A before debounce fires.
    h.rerender({ value: { text: "A" } });
    expect(h.current().status).toBe("saved");
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);

    await vi.advanceTimersByTimeAsync(1000);
    expect(persist).not.toHaveBeenCalled();
  });

  it("stops queued flushes on CONFLICT / NOT_FOUND and invokes onConflict", async () => {
    let resolveTask!: (r: ActionResult<{ RowVer: number }>) => void;
    const persist = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "stale" },
    });
    const onConflict = vi.fn();
    const h = mountSerializedSave({
      initialRowVer: 4,
      value: { n: 1 },
      enabled: true,
      maxJsonLength: 1000,
      persist,
      onConflict,
    });

    // Simulate out-of-band withRowVer encountering CONFLICT while a snapshot is queued.
    const rowVerCall = h.current().withRowVer(
      () =>
        new Promise<ActionResult<{ RowVer: number }>>((resolve) => {
          resolveTask = resolve;
        }),
    );
    void h.current().saveNow({ n: 2 }); // queued behind active withRowVer

    resolveTask({ ok: false, error: { code: "CONFLICT", message: "409" } });
    await rowVerCall;
    await h.flush();

    expect(h.current().status).toBe("conflict");
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(persist).not.toHaveBeenCalled();

    // Subsequent persist-time NOT_FOUND after reset also halts cleanly.
    h.current().reset({ n: 10 }, 5);
    await h.flush();
    expect(h.current().status).toBe("saved");
    expect(h.current().rowVer()).toBe(5);
    persist.mockResolvedValueOnce({ ok: false, error: { code: "NOT_FOUND", message: "gone" } });
    await h.current().saveNow({ n: 11 });
    await h.flush();
    expect(h.current().status).toBe("conflict");
    expect(onConflict).toHaveBeenCalledTimes(2);
  });

  it("resyncs from newer initialRowVer when clean, without overwriting dirty local edits", async () => {
    const persist = vi.fn().mockResolvedValue({ ok: true, data: { RowVer: 9 } });
    const h = mountSerializedSave({
      initialRowVer: 1,
      value: { label: "server-v1" },
      enabled: true,
      maxJsonLength: 1000,
      autosaveMs: 500,
      persist,
    });

    // Clean instance receives refreshed server props: must adopt RowVer=2 without saving.
    h.rerender({ initialRowVer: 2, value: { label: "server-v2" } });
    await h.flush();
    expect(h.current().status).toBe("saved");
    expect(h.current().rowVer()).toBe(2);
    await vi.advanceTimersByTimeAsync(600);
    expect(persist).not.toHaveBeenCalled();

    // Dirty instance receives refreshed server initialRowVer=3: keep local RowVer=2 & dirty state.
    h.rerender({ value: { label: "local-draft" } });
    expect(h.current().status).toBe("unsaved");
    h.rerender({ initialRowVer: 3 });
    expect(h.current().rowVer()).toBe(2);
    expect(h.current().status).toBe("unsaved");
  });
});
