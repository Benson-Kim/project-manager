import { describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  isListening: vi.fn<(host: string, port: number) => Promise<boolean>>(),
  getServiceState: vi.fn<(instance: string) => Promise<string>>(),
  startService: vi.fn<(instance: string) => Promise<boolean>>(),
}));
vi.mock("../windows-sql-service", () => ({
  ...service,
  defaultWindowsSqlServiceAdapter: service,
}));

import { isRequestTimeout, isUnreachable, sql } from "../db";
import { DatabaseTimeoutError, DatabaseUnavailableError } from "../errors";

/** What the driver raises when a statement outlives its timeout: the request failed, the connection did not. */
const slowStatement = () => new sql.RequestError("Timeout: Request failed to complete in 30000ms");

/** What it raises when the connection itself timed out, or the socket died under a running request. */
const deadSocket = () => new sql.ConnectionError("Failed to connect in 15000ms");

function withCode<T extends Error>(err: T, code: string): T {
  return Object.assign(err, { code });
}

/**
 * The timeout arm of `bindAndExecute`: a statement that ran out of time asks the engine
 * for one small request before anybody calls the server gone.
 */
async function callSlowProc(serves: () => Promise<boolean>, recover: () => void) {
  const err = withCode(slowStatement(), "ETIMEOUT");
  if (!isRequestTimeout(err)) throw new Error("not classified as a request timeout");
  if (await serves()) throw new DatabaseTimeoutError();
  recover();
  throw new DatabaseUnavailableError();
}

describe("a statement that ran out of time", () => {
  it("is told apart from a connection that failed", () => {
    expect(isRequestTimeout(withCode(slowStatement(), "ETIMEOUT"))).toBe(true);
    expect(isRequestTimeout(withCode(deadSocket(), "ETIMEOUT"))).toBe(false);
    expect(isRequestTimeout(withCode(slowStatement(), "EREQUEST"))).toBe(false);
    expect(isRequestTimeout(new Error("Timeout: Request failed to complete in 30000ms"))).toBe(
      false,
    );
  });

  it("still counts as silence on its own, so the arm order decides the outcome", () => {
    // Both arms match a timed-out request. The timeout arm runs first precisely because
    // this one cannot tell a slow statement from an engine that stopped serving.
    expect(isUnreachable(withCode(slowStatement(), "ETIMEOUT"))).toBe(true);
  });

  it("does not call a working server gone, and starts nothing", async () => {
    const serves = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const recover = vi.fn();

    await expect(callSlowProc(serves, recover)).rejects.toBeInstanceOf(DatabaseTimeoutError);

    expect(serves).toHaveBeenCalledOnce();
    expect(recover).not.toHaveBeenCalled();
    expect(service.startService).not.toHaveBeenCalled();
  });

  it("is an outage when the engine cannot serve a small request either", async () => {
    const serves = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
    const recover = vi.fn();

    await expect(callSlowProc(serves, recover)).rejects.toBeInstanceOf(DatabaseUnavailableError);

    expect(recover).toHaveBeenCalledOnce();
  });

  it("is never a timeout the caller can mistake for a proc's own error", () => {
    const timedOut = new DatabaseTimeoutError();
    expect(timedOut.code).toBe("INTERNAL");
    expect(timedOut).not.toBeInstanceOf(DatabaseUnavailableError);
  });
});
