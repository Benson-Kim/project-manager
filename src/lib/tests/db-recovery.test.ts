import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWebDatabaseRecovery, RETRY_AFTER_FAILURE_MS } from "../db-recovery";
import type { ServiceState } from "../db-recovery-engine";
import type { SqlServiceAdapter } from "../windows-sql-service";

const target = { instance: "SQLEXPRESS", host: "localhost", port: 1433 };

function makeService() {
  return {
    isListening: vi.fn<SqlServiceAdapter["isListening"]>(),
    getServiceState: vi.fn<SqlServiceAdapter["getServiceState"]>(),
    startService: vi.fn<SqlServiceAdapter["startService"]>(),
  };
}

function setup(probe: () => Promise<void>, service: ReturnType<typeof makeService>) {
  let clock = 0;
  const recover = createWebDatabaseRecovery(target, {
    probe,
    serves: async () => true,
    service,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  return { recover, advance: (ms: number) => (clock += ms) };
}

describe("web database recovery", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("starts a stopped service and waits until the app can log in", async () => {
    const service = makeService();
    service.isListening.mockResolvedValue(false);
    service.getServiceState.mockResolvedValue("stopped");
    service.startService.mockResolvedValue(true);
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("starting"))
      .mockResolvedValue();
    const { recover } = setup(probe, service);

    await expect(recover()).resolves.toBe(true);
    expect(service.startService).toHaveBeenCalledWith("SQLEXPRESS", expect.anything());
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("only logs in again when SQL Server is already listening", async () => {
    const service = makeService();
    service.isListening.mockResolvedValue(true);
    const { recover } = setup(async () => {}, service);

    await expect(recover()).resolves.toBe(true);
    expect(service.getServiceState).not.toHaveBeenCalled();
    expect(service.startService).not.toHaveBeenCalled();
  });

  it("fails fast after a refused start, then tries again once the pause is over", async () => {
    const service = makeService();
    service.isListening.mockResolvedValue(false);
    service.getServiceState.mockResolvedValue("stopped");
    service.startService.mockResolvedValue(false);
    const { recover, advance } = setup(async () => {}, service);

    await expect(recover()).resolves.toBe(false);
    await expect(recover()).resolves.toBe(false);
    expect(service.startService).toHaveBeenCalledTimes(1);

    advance(RETRY_AFTER_FAILURE_MS);
    await expect(recover()).resolves.toBe(false);
    expect(service.startService).toHaveBeenCalledTimes(2);
  });

  it("gives up when the login still fails after the wait", async () => {
    const service = makeService();
    service.isListening.mockResolvedValue(true);
    const { recover } = setup(() => Promise.reject(new Error("login failed")), service);

    await expect(recover()).resolves.toBe(false);
  });

  it("never starts a service that is missing or paused", async () => {
    const service = makeService();
    service.isListening.mockResolvedValue(false);
    service.getServiceState.mockResolvedValue("paused" as ServiceState);
    const { recover } = setup(async () => {}, service);

    await expect(recover()).resolves.toBe(false);
    expect(service.startService).not.toHaveBeenCalled();
  });
});
