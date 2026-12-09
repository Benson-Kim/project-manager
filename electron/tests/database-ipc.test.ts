import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { registerDatabaseIpc } from "../database-ipc";
import { DATABASE_READY_CHANNEL } from "../ipc-channels";

function setup(
  url: string | undefined = "http://127.0.0.1:3001",
  opts: { cooldownMs?: number; now?: () => number; warn?: (line: string) => void } = {},
) {
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>;
  const ensureReady = vi.fn().mockResolvedValue(true);
  registerDatabaseIpc({
    handle(channel, handler) {
      expect(channel).toBe(DATABASE_READY_CHANNEL);
      invoke = handler;
    },
    serverUrl: () => url,
    ensureReady,
    cooldownMs: opts.cooldownMs,
    now: opts.now,
    log: opts.warn ? { warn: opts.warn } : undefined,
  });
  return { invoke, ensureReady };
}

function event(url: string, mainFrame = true): IpcMainInvokeEvent {
  const frame = { url };
  return {
    senderFrame: frame,
    sender: { mainFrame: mainFrame ? frame : {} },
  } as unknown as IpcMainInvokeEvent;
}

describe("database readiness IPC", () => {
  it("allows the current app page to request readiness without exposing configuration", async () => {
    const d = setup();
    expect(await d.invoke(event("http://127.0.0.1:3001/login"))).toBe(true);
    expect(d.ensureReady).toHaveBeenCalledOnce();
    expect(d.ensureReady).toHaveBeenCalledWith();
  });

  it.each([
    "https://example.com/login",
    "http://127.0.0.1:3002/login",
    "file:///C:/app/login.html",
    "not a URL",
  ])("rejects an untrusted or stale server URL: %s", async (url) => {
    const d = setup();
    await expect(d.invoke(event(url))).rejects.toThrow("app's own pages");
    expect(d.ensureReady).not.toHaveBeenCalled();
  });

  it("rejects subframes even when they have the app origin", async () => {
    const d = setup();
    await expect(d.invoke(event("http://127.0.0.1:3001/login", false))).rejects.toThrow();
    expect(d.ensureReady).not.toHaveBeenCalled();
  });

  it("rejects a missing sender frame and an app server that has not started", async () => {
    const d = setup();
    await expect(d.invoke({ senderFrame: null } as IpcMainInvokeEvent)).rejects.toThrow();
    const notStarted = setup();
    // Change the supplied server URL before registration, matching bootstrap before a server exists.
    let invoke!: (e: IpcMainInvokeEvent) => Promise<boolean>;
    registerDatabaseIpc({
      handle: (_channel, handler) => {
        invoke = handler;
      },
      serverUrl: () => undefined,
      ensureReady: notStarted.ensureReady,
    });
    await expect(invoke(event("http://127.0.0.1:3001/login"))).rejects.toThrow();
    expect(notStarted.ensureReady).not.toHaveBeenCalled();
  });

  it("rejects renderer-supplied targets or commands", async () => {
    const d = setup();
    await expect(
      d.invoke(event("http://127.0.0.1:3001/login"), { instanceName: "other" }),
    ).rejects.toThrow();
    expect(d.ensureReady).not.toHaveBeenCalled();
  });

  it("returns a declined or failed recovery without reporting success", async () => {
    const d = setup();
    d.ensureReady.mockResolvedValue(false);
    expect(await d.invoke(event("http://127.0.0.1:3001/login"))).toBe(false);
  });

  it("rate-limits repeated database:ensure-ready calls within cooldown and shares in-flight promises", async () => {
    let clock = 10_000;
    const warn = vi.fn();
    let resolveReady!: (v: boolean) => void;
    let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>;
    const ensureReady = vi
      .fn()
      .mockImplementationOnce(() => new Promise<boolean>((r) => (resolveReady = r)))
      .mockResolvedValueOnce(true);

    registerDatabaseIpc({
      handle: (_ch, h) => {
        invoke = h;
      },
      serverUrl: () => "http://127.0.0.1:3001",
      ensureReady,
      cooldownMs: 5_000,
      now: () => clock,
      log: { warn },
    });

    const p1 = invoke(event("http://127.0.0.1:3001/login"));
    const p2 = invoke(event("http://127.0.0.1:3001/login"));
    expect(ensureReady).toHaveBeenCalledTimes(1);
    resolveReady(true);
    expect(await Promise.all([p1, p2])).toEqual([true, true]);

    clock += 1_000;
    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(true);
    expect(ensureReady).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();

    clock += 5_000;
    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(true);
    expect(ensureReady).toHaveBeenCalledTimes(2);
  });

  it("rate-limits repeated database:ensure-ready calls after a failure", async () => {
    let clock = 20_000;
    const warn = vi.fn();
    let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>;
    const ensureReady = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    registerDatabaseIpc({
      handle: (_ch, h) => {
        invoke = h;
      },
      serverUrl: () => "http://127.0.0.1:3001",
      ensureReady,
      cooldownMs: 5_000,
      now: () => clock,
      log: { warn },
    });

    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(false);
    clock += 1_000;
    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(false);
    expect(ensureReady).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cooldown"));

    clock += 5_000;
    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(true);
    expect(ensureReady).toHaveBeenCalledTimes(2);
  });

  it("resets lastOutcome to false when ensureReady rejects so cooldown does not return stale true", async () => {
    let clock = 30_000;
    const warn = vi.fn();
    let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>;
    const ensureReady = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("sql down"));

    registerDatabaseIpc({
      handle: (_ch, h) => {
        invoke = h;
      },
      serverUrl: () => "http://127.0.0.1:3001",
      ensureReady,
      cooldownMs: 5_000,
      now: () => clock,
      log: { warn },
    });

    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(true);
    clock += 5_000;
    await expect(invoke(event("http://127.0.0.1:3001/login"))).rejects.toThrow("sql down");

    clock += 1_000;
    expect(await invoke(event("http://127.0.0.1:3001/login"))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cooldown"));
  });
});
