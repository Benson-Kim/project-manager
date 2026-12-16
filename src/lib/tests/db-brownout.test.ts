import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  isListening: vi.fn<(host: string, port: number) => Promise<boolean>>(),
  getServiceState: vi.fn<(instance: string) => Promise<string>>(),
  startService: vi.fn<(instance: string) => Promise<boolean>>(),
}));
vi.mock("../windows-sql-service", () => ({
  ...service,
  defaultWindowsSqlServiceAdapter: service,
}));

import { createDbWatchdog, type WatchdogDeps } from "../../../electron/db-watchdog";
import { isUnreachable } from "../db";
import { createWebDatabaseRecovery, RETRY_AFTER_FAILURE_MS } from "../db-recovery";

const target = { instance: "SQLEXPRESS", host: "localhost", port: 1433 };

const timedOutRequest = () =>
  Object.assign(new Error("Timeout: Request failed to complete in 15000ms"), {
    name: "RequestError",
    code: "ETIMEOUT",
  });

let logLines: string[];

const brownoutLine = () => logLines.filter((line) => line.includes("answering but not working"));

/** Both halves of the log a client PC keeps: the server's console, piped into main.log, and the desktop's own logger. */
function watchdogLog(): WatchdogDeps["log"] {
  return {
    file: "",
    info: (message) => logLines.push(`INFO ${message}`),
    warn: (message) => logLines.push(`WARN ${message}`),
    error: (message) => logLines.push(`ERROR ${message}`),
  };
}

/**
 * SQL Express paged out under memory pressure: the port answers and a fresh login
 * still completes, while every real request times out.
 */
function brownout() {
  service.isListening.mockResolvedValue(true);
  return {
    probe: vi.fn<() => Promise<void>>().mockResolvedValue(),
    serves: vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
    query: vi.fn(async (): Promise<never> => {
      throw timedOutRequest();
    }),
  };
}

/** The unreachable arm of `bindAndExecute`: classify, fire recovery, give up on the request. */
async function callProc(
  query: () => Promise<unknown>,
  recover: () => Promise<boolean>,
): Promise<{ failed: boolean; recovery: Promise<boolean> | undefined }> {
  try {
    await query();
    return { failed: false, recovery: undefined };
  } catch (err) {
    if (!isUnreachable(err)) throw err;
    return { failed: true, recovery: recover() };
  }
}

describe("a database that answers but cannot serve", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    logLines = [];
    const record =
      (level: string) =>
      (...args: unknown[]) => {
        logLines.push(`${level} ${args.map((a) => String(a)).join(" ")}`);
      };
    vi.spyOn(console, "info").mockImplementation(record("INFO"));
    vi.spyOn(console, "warn").mockImplementation(record("WARN"));
    vi.spyOn(console, "error").mockImplementation(record("ERROR"));
  });

  it("refuses to call it ready while every query times out", async () => {
    const { probe, serves, query } = brownout();
    const recover = createWebDatabaseRecovery(target, { probe, serves });

    const { failed, recovery } = await callProc(query, recover);

    expect(failed).toBe(true);
    expect(await recovery).toBe(false);
    expect(serves).toHaveBeenCalledOnce();
    expect(service.getServiceState).not.toHaveBeenCalled();
    expect(service.startService).not.toHaveBeenCalled();
  });

  it("says what it found in words a client PC's log keeps", async () => {
    const { probe, serves, query } = brownout();
    const recover = createWebDatabaseRecovery(target, { probe, serves });

    await (
      await callProc(query, recover)
    ).recovery;

    expect(brownoutLine()).toEqual([
      "WARN [database] the database is answering but not working: it is listening and it " +
        "accepted a sign-in, but a test request never came back. The PC may be low on memory.",
    ]);
  });

  it("opens one login for the episode, not one for every timed-out query", async () => {
    const { probe, serves, query } = brownout();
    let clock = 0;
    const recover = createWebDatabaseRecovery(target, { probe, serves, now: () => clock });

    for (let i = 0; i < 5; i++) {
      expect(await (await callProc(query, recover)).recovery).toBe(false);
      clock += 1_000;
    }

    expect(probe).toHaveBeenCalledOnce();
    expect(serves).toHaveBeenCalledOnce();
    expect(service.isListening).toHaveBeenCalledOnce();
    expect(brownoutLine()).toHaveLength(1);

    clock += RETRY_AFTER_FAILURE_MS;
    expect(await (await callProc(query, recover)).recovery).toBe(false);
    expect(serves).toHaveBeenCalledTimes(2);
    expect(brownoutLine()).toHaveLength(1);
  });

  it("reports a second episode after the first one ends", async () => {
    const { probe, serves, query } = brownout();
    let clock = 0;
    const recover = createWebDatabaseRecovery(target, { probe, serves, now: () => clock });

    await (
      await callProc(query, recover)
    ).recovery;
    clock += RETRY_AFTER_FAILURE_MS;
    serves.mockResolvedValue(true);
    expect(await recover()).toBe(true);

    serves.mockResolvedValue(false);
    await (
      await callProc(query, recover)
    ).recovery;
    expect(brownoutLine()).toHaveLength(2);
  });

  it("is an outage to the watchdog, which offers help once", async () => {
    const { probe, serves, query } = brownout();
    let clock = 0;
    const recover = createWebDatabaseRecovery(target, { probe, serves, now: () => clock });
    const deps = {
      reachable: () => serves(),
      ensureReady: recover,
      onRecovered: vi.fn(),
      attended: () => true,
      onDown: vi.fn(async () => true),
      log: watchdogLog(),
    };
    const watchdog = createDbWatchdog(deps);

    for (let i = 0; i < 3; i++) {
      await callProc(query, recover);
      expect(await watchdog.check()).toBe("down");
      clock += 1_000;
    }

    expect(deps.onDown).toHaveBeenCalledOnce();
    expect(deps.onRecovered).not.toHaveBeenCalled();
  });

  it("no longer leaves a log like a working morning", async () => {
    const watchdog = (serves: () => Promise<boolean>, recover: () => Promise<boolean>) =>
      createDbWatchdog({
        reachable: serves,
        ensureReady: recover,
        onRecovered: vi.fn(),
        attended: () => true,
        onDown: vi.fn(async () => true),
        log: watchdogLog(),
      });

    const probe = vi.fn<() => Promise<void>>().mockResolvedValue();
    const serves = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    service.isListening.mockResolvedValue(true);
    const healthy = createWebDatabaseRecovery(target, { probe, serves });
    const healthyWatchdog = watchdog(serves, healthy);
    for (let i = 0; i < 3; i++) expect(await healthyWatchdog.check()).toBe("ok");

    const working = [...logLines];
    logLines = [];

    const unusable = brownout();
    const recover = createWebDatabaseRecovery(target, unusable);
    const unusableWatchdog = watchdog(unusable.serves, recover);
    for (let i = 0; i < 3; i++) {
      expect((await callProc(unusable.query, recover)).failed).toBe(true);
      expect(await unusableWatchdog.check()).toBe("down");
    }

    expect(working).toEqual([]);
    expect(logLines).not.toEqual(working);
    expect(brownoutLine()).toHaveLength(1);
  });

  it("still records a plain outage in its own words", async () => {
    service.isListening.mockResolvedValue(false);
    service.getServiceState.mockResolvedValue("stopped");
    service.startService.mockResolvedValue(false);
    const recover = createWebDatabaseRecovery(target, {
      probe: vi.fn<() => Promise<void>>().mockResolvedValue(),
      serves: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    });

    expect(await recover()).toBe(false);
    expect(logLines).toEqual(["WARN [database] connection unavailable (service stopped)"]);
  });
});
