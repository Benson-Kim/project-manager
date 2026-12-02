import { describe, expect, it, vi } from "vitest";
import { PROBE_PROC, servedOneRequest, type ProbeConnection } from "../db-probe";

const silent = (err: unknown) => (err as { code?: string }).code === "ETIMEOUT";

function connection(execute: () => Promise<unknown>) {
  const close = vi.fn<ProbeConnection["close"]>().mockResolvedValue(undefined);
  return {
    close,
    open: async (): Promise<ProbeConnection> => ({ request: () => ({ execute }), close }),
  };
}

const timedOut = () => Object.assign(new Error("Timeout"), { code: "ETIMEOUT" });
const answered = () => Object.assign(new Error("permission denied"), { code: "EREQUEST" });

describe("proving the engine served a request", () => {
  it("runs the probe procedure and closes what it opened", async () => {
    const execute = vi.fn().mockResolvedValue({});
    const { open, close } = connection(execute);

    expect(await servedOneRequest(open, silent)).toBe(true);
    expect(execute).toHaveBeenCalledWith(PROBE_PROC);
    expect(close).toHaveBeenCalledOnce();
  });

  it("counts a request that never came back against the engine", async () => {
    const { open, close } = connection(() => Promise.reject(timedOut()));

    expect(await servedOneRequest(open, silent)).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });

  it("counts an error the engine itself returned as served", async () => {
    const { open } = connection(() => Promise.reject(answered()));

    expect(await servedOneRequest(open, silent)).toBe(true);
  });

  it("counts a login the engine refused as served, and silence as not", async () => {
    expect(await servedOneRequest(() => Promise.reject(answered()), silent)).toBe(true);
    expect(await servedOneRequest(() => Promise.reject(timedOut()), silent)).toBe(false);
  });

  it("answers even when closing the connection fails", async () => {
    const open = async (): Promise<ProbeConnection> => ({
      request: () => ({ execute: () => Promise.resolve({}) }),
      close: () => Promise.reject(new Error("already closed")),
    });

    expect(await servedOneRequest(open, silent)).toBe(true);
  });
});
