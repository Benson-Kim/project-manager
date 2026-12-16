import { describe, expect, it, vi } from "vitest";
import { createDbWatchdog, OFFER_INTERVAL_MS, type WatchdogDeps } from "../db-watchdog";

function deps(overrides: Partial<WatchdogDeps> = {}) {
  return {
    reachable: vi.fn<WatchdogDeps["reachable"]>().mockResolvedValue(true),
    ensureReady: vi.fn<WatchdogDeps["ensureReady"]>().mockResolvedValue(true),
    attended: vi.fn<WatchdogDeps["attended"]>().mockReturnValue(true),
    onRecovered: vi.fn(),
    onDown: vi.fn<WatchdogDeps["onDown"]>().mockResolvedValue(true),
    log: { file: "", info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    ...overrides,
  };
}

describe("database watchdog", () => {
  it("uses only a cheap probe while the engine answers", async () => {
    const d = deps();
    expect(await createDbWatchdog(d).check()).toBe("ok");
    expect(d.ensureReady).not.toHaveBeenCalled();
    expect(d.onDown).not.toHaveBeenCalled();
  });

  it("delegates an outage to shared recovery and says nothing when it works", async () => {
    const d = deps({ reachable: vi.fn().mockResolvedValue(false) });
    expect(await createDbWatchdog(d).check()).toBe("recovered");
    expect(d.ensureReady).toHaveBeenCalledOnce();
    expect(d.onRecovered).not.toHaveBeenCalled();
    expect(d.onDown).not.toHaveBeenCalled();
  });

  it("offers help once per outage, including after an outside recovery", async () => {
    const reachable = vi.fn<WatchdogDeps["reachable"]>().mockResolvedValue(false);
    let time = 0;
    const d = deps({
      reachable,
      ensureReady: vi.fn().mockResolvedValue(false),
      now: () => time,
    });
    const watchdog = createDbWatchdog(d);
    expect(await watchdog.check()).toBe("down");
    expect(await watchdog.check()).toBe("down");
    expect(d.onDown).toHaveBeenCalledOnce();

    reachable.mockResolvedValue(true);
    expect(await watchdog.check()).toBe("ok");
    expect(d.onRecovered).toHaveBeenCalledOnce();
    expect(await watchdog.check()).toBe("ok");
    expect(d.onRecovered).toHaveBeenCalledOnce();

    // An engine that fails again soon after does not bring the offer back.
    reachable.mockResolvedValue(false);
    expect(await watchdog.check()).toBe("down");
    expect(d.onDown).toHaveBeenCalledOnce();
    reachable.mockResolvedValue(true);
    expect(await watchdog.check()).toBe("ok");
    expect(d.onRecovered).toHaveBeenCalledOnce();

    time = OFFER_INTERVAL_MS;
    reachable.mockResolvedValue(false);
    expect(await watchdog.check()).toBe("down");
    expect(d.onDown).toHaveBeenCalledTimes(2);
  });

  it("stays silent while the app is closed to the tray, however often the engine fails", async () => {
    const reachable = vi.fn<WatchdogDeps["reachable"]>();
    const ensureReady = vi.fn<WatchdogDeps["ensureReady"]>();
    const d = deps({ reachable, ensureReady, attended: vi.fn().mockReturnValue(false) });
    const watchdog = createDbWatchdog(d);
    for (let i = 0; i < 5; i++) {
      reachable.mockResolvedValue(false);
      ensureReady.mockResolvedValue(false);
      expect(await watchdog.check()).toBe("down");
      ensureReady.mockResolvedValue(true);
      expect(await watchdog.check()).toBe("recovered");
      reachable.mockResolvedValue(true);
      expect(await watchdog.check()).toBe("ok");
    }
    expect(d.onDown).not.toHaveBeenCalled();
    expect(d.onRecovered).not.toHaveBeenCalled();
  });

  it("offers help when the user comes back to an outage that began in the tray", async () => {
    const attended = vi.fn<WatchdogDeps["attended"]>().mockReturnValue(false);
    const d = deps({
      attended,
      reachable: vi.fn().mockResolvedValue(false),
      ensureReady: vi.fn().mockResolvedValue(false),
    });
    const watchdog = createDbWatchdog(d);
    await watchdog.check();
    expect(d.onDown).not.toHaveBeenCalled();
    attended.mockReturnValue(true);
    await watchdog.check();
    expect(d.onDown).toHaveBeenCalledOnce();
  });

  it("does not announce a recovery once the user has closed the app to the tray", async () => {
    const reachable = vi.fn<WatchdogDeps["reachable"]>().mockResolvedValue(false);
    const attended = vi.fn<WatchdogDeps["attended"]>().mockReturnValue(true);
    const d = deps({ reachable, attended, ensureReady: vi.fn().mockResolvedValue(false) });
    const watchdog = createDbWatchdog(d);
    await watchdog.check();
    expect(d.onDown).toHaveBeenCalledOnce();
    attended.mockReturnValue(false);
    reachable.mockResolvedValue(true);
    await watchdog.check();
    expect(d.onRecovered).not.toHaveBeenCalled();
  });

  it("offers again in the same outage when the offer never reached the screen", async () => {
    const d = deps({
      reachable: vi.fn().mockResolvedValue(false),
      ensureReady: vi.fn().mockResolvedValue(false),
      onDown: vi.fn<WatchdogDeps["onDown"]>().mockResolvedValue(false),
    });
    const watchdog = createDbWatchdog(d);
    await watchdog.check();
    await watchdog.check();
    expect(d.onDown).toHaveBeenCalledTimes(2);
  });

  it("handles a failed probe and releases the lock for the next check", async () => {
    const d = deps({
      reachable: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(true),
    });
    const watchdog = createDbWatchdog(d);
    expect(await watchdog.check()).toBe("down");
    expect(d.onDown).toHaveBeenCalledOnce();
    expect(await watchdog.check()).toBe("ok");
  });

  it("handles a recovery exception as an outage", async () => {
    const d = deps({
      reachable: vi.fn().mockResolvedValue(false),
      ensureReady: vi.fn().mockRejectedValue(new Error("timeout")),
    });
    expect(await createDbWatchdog(d).check()).toBe("down");
    expect(d.onDown).toHaveBeenCalledOnce();
  });

  it("never runs two checks at once while recovery is pending", async () => {
    let finish!: (ok: boolean) => void;
    const d = deps({
      reachable: vi.fn().mockResolvedValue(false),
      ensureReady: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      ),
    });
    const watchdog = createDbWatchdog(d);
    const first = watchdog.check();
    await vi.waitFor(() => expect(d.ensureReady).toHaveBeenCalled());
    expect(await watchdog.check()).toBe("busy");
    finish(true);
    expect(await first).toBe("recovered");
  });
});
