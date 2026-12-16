import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REGISTERED_KEY = Symbol.for("modulus.instrumentation.registered");
const closePool = vi.fn(async () => {});
const mockHeaders = vi.fn();

vi.mock("@/lib/db", () => ({ closePool }));
vi.mock("next/headers", () => ({ headers: () => mockHeaders() }));
vi.mock("@/modules/calendar-sync/own-calendars", () => ({}));

import { register } from "../instrumentation";
import { resolveRequestId, setRequestHeaderReader } from "../lib/request-context";

describe("instrumentation register()", () => {
  const origRuntime = process.env.NEXT_RUNTIME;
  const origManual = process.env.NEXT_MANUAL_SIG_HANDLE;

  beforeEach(() => {
    delete (globalThis as Record<symbol, boolean | undefined>)[REGISTERED_KEY];
    closePool.mockClear();
    mockHeaders.mockReset();
    setRequestHeaderReader(undefined);
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.NEXT_RUNTIME = origRuntime;
    if (origManual === undefined) delete process.env.NEXT_MANUAL_SIG_HANDLE;
    else process.env.NEXT_MANUAL_SIG_HANDLE = origManual;
    setRequestHeaderReader(undefined);
    process.removeAllListeners("SIGTERM");
    process.removeAllListeners("SIGINT");
    vi.restoreAllMocks();
  });

  it("eagerly wires closePool on SIGTERM/SIGINT and resolves request IDs via Next headers in nodejs runtime", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    await register();

    mockHeaders.mockResolvedValue(new Headers({ "x-request-id": "req-inst-1234" }));
    expect(await resolveRequestId()).toBe("req-inst-1234");

    process.emit("SIGTERM");
    expect(closePool).toHaveBeenCalledTimes(1);
  });

  it("exits cleanly after closePool resolves when NEXT_MANUAL_SIG_HANDLE=1", async () => {
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.NEXT_MANUAL_SIG_HANDLE = "1";
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    await register();
    process.emit("SIGINT");
    await Promise.resolve();
    await Promise.resolve();

    expect(closePool).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});
