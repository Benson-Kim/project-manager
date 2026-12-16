import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  class MssqlError extends Error {
    code?: string;
    number?: number;
    constructor(message: string, code?: string, number?: number) {
      super(message);
      this.code = code;
      this.number = number;
    }
  }
  class RequestError extends MssqlError {
    constructor(message: string, code?: string, number?: number) {
      super(message, code, number);
      this.name = "RequestError";
    }
  }
  class ConnectionError extends MssqlError {
    constructor(message: string, code?: string) {
      super(message, code);
      this.name = "ConnectionError";
    }
  }

  const inputs: Array<{ key: string; args: unknown[] }> = [];
  const txCalls: string[] = [];
  const handlers: Record<string, (err: unknown) => void> = {};

  const mockControl = {
    connectImpl: async (): Promise<void> => {},
    executeImpl: async (): Promise<unknown> => ({
      recordset: [{ id: 1 }],
      recordsets: [[{ id: 1 }], [{ count: 2 }]],
      returnValue: 0,
      rowsAffected: [1],
    }),
    rollbackThrows: false,
    recoverResult: false,
    closeCount: 0,
    connectCount: 0,
  };

  class FakeRequest {
    constructor(public readonly tx?: unknown) {}
    input(key: string, ...args: unknown[]) {
      inputs.push({ key, args });
      return this;
    }
    execute() {
      return mockControl.executeImpl();
    }
  }

  class FakeTransaction {
    constructor(public readonly pool: unknown) {}
    async begin() {
      txCalls.push("begin");
    }
    async commit() {
      txCalls.push("commit");
    }
    async rollback() {
      txCalls.push("rollback");
      if (mockControl.rollbackThrows) throw new Error("socket closed");
    }
  }

  class FakeConnectionPool {
    connected = false;
    // Match mssql v12 / tarn: pool holds internal methods, not numeric counts, and
    // ConnectionPool exposes size/available/borrowed/pending directly via getters.
    pool = {};
    get size() {
      return 2;
    }
    get available() {
      return 1;
    }
    get borrowed() {
      return 1;
    }
    get pending() {
      return 0;
    }
    constructor(public readonly config: Record<string, unknown>) {}
    async connect() {
      mockControl.connectCount += 1;
      await mockControl.connectImpl();
      this.connected = true;
      return this;
    }
    on(event: string, fn: (err: unknown) => void) {
      handlers[event] = fn;
      return this;
    }
    request() {
      return new FakeRequest();
    }
    async close() {
      mockControl.closeCount += 1;
      this.connected = false;
    }
  }

  return {
    MssqlError,
    RequestError,
    ConnectionError,
    FakeRequest,
    FakeTransaction,
    FakeConnectionPool,
    inputs,
    txCalls,
    handlers,
    mockControl,
  };
});

vi.mock("mssql", () => {
  const sql = {
    ConnectionPool: state.FakeConnectionPool,
    Request: state.FakeRequest,
    Transaction: state.FakeTransaction,
    RequestError: state.RequestError,
    ConnectionError: state.ConnectionError,
    NVarChar: (n: number) => ({ type: "NVarChar", length: n }),
  };
  return { default: sql, ...sql };
});

vi.mock("../env", () => ({
  getEnv: () => ({
    DB_SERVER: "localhost",
    DB_PORT: 1433,
    DB_NAME: "ProjectManager",
    DB_USER: "pm_web",
    DB_PASSWORD: "x",
    TRUST_SERVER_CERT: true,
  }),
}));

vi.mock("../db-recovery", () => ({
  recoverDatabase: vi.fn(async () => state.mockControl.recoverResult),
}));

import {
  closePool,
  execProc,
  execProcFull,
  execProcSets,
  execProcTx,
  getDbPoolMetrics,
  getPool,
  isUnreachable,
  withTransaction,
} from "../db";
import { recoverDatabase } from "../db-recovery";
import { AppError, DatabaseUnavailableError } from "../errors";

describe("src/lib/db.ts gateway", () => {
  beforeEach(async () => {
    await closePool();
    state.inputs.length = 0;
    state.txCalls.length = 0;
    state.mockControl.connectImpl = async () => {};
    state.mockControl.executeImpl = async () => ({
      recordset: [{ id: 1 }],
      recordsets: [[{ id: 1 }], [{ count: 2 }]],
      returnValue: 0,
      rowsAffected: [1],
    });
    state.mockControl.rollbackThrows = false;
    state.mockControl.recoverResult = false;
    state.mockControl.closeCount = 0;
    state.mockControl.connectCount = 0;
    vi.mocked(recoverDatabase).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    await closePool();
    vi.restoreAllMocks();
  });

  it("caches the pool, reports pool metrics, and closes cleanly", async () => {
    const before = getDbPoolMetrics();
    expect(before.connected).toBe(false);
    expect(before.activeQueries).toBe(0);

    const p1 = await getPool();
    const p2 = await getPool();
    expect(p1).toBe(p2);
    expect(state.mockControl.connectCount).toBe(1);

    const open = getDbPoolMetrics();
    expect(open.connected).toBe(true);
    expect(open.size).toBe(2);
    expect(open.borrowed).toBe(1);

    state.handlers.error?.(new Error("idle socket reset"));
    expect(console.error).toHaveBeenCalledWith("[db] pool error:", expect.any(Object));

    await closePool();
    expect(state.mockControl.closeCount).toBe(1);
    expect(getDbPoolMetrics().connected).toBe(false);
  });

  it("does not cache a failed connection promise so subsequent calls retry", async () => {
    state.mockControl.connectImpl = async () => {
      throw new Error("transient refusal");
    };
    await expect(getPool()).rejects.toThrow("transient refusal");

    state.mockControl.connectImpl = async () => {};
    await expect(getPool()).resolves.toBeDefined();
    expect(state.mockControl.connectCount).toBe(2);
  });

  it("executes execProc, execProcFull, and execProcSets with parameter binding", async () => {
    const payload = Buffer.from("abc");
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const rows = await execProc<{ id: number }>("dbo.usp_Sample_Get", {
      ActorUserId: 7,
      IpAddress: "2001:0db8:85a3:0000:0000:8a2e:0370:7334",
      Payload: payload,
      CreatedAt: createdAt,
      Note: null,
    });
    expect(rows).toEqual([{ id: 1 }]);
    expect(state.inputs).toEqual([
      { key: "ActorUserId", args: [7] },
      { key: "IpAddress", args: ["2001:0db8:85a3:0000:0000:8a2e:0370:7334"] },
      { key: "Payload", args: [payload] },
      { key: "CreatedAt", args: [createdAt] },
      { key: "Note", args: [null] },
    ]);

    const full = await execProcFull<{ id: number }>("dbo.usp_Sample_Get");
    expect(full).toEqual({ rows: [{ id: 1 }], returnValue: 0, rowsAffected: [1] });

    const sets = await execProcSets("dbo.usp_Sample_Multi");
    expect(sets).toEqual([[{ id: 1 }], [{ count: 2 }]]);
  });

  it("commits transactions on success and rolls back on error (even if rollback throws)", async () => {
    const out = await withTransaction(async (tx) => {
      const r = await execProcTx<{ id: number }>(tx, "dbo.usp_Sample_Write", { Name: "a" });
      return r.length;
    });
    expect(out).toBe(1);
    expect(state.txCalls).toEqual(["begin", "commit"]);

    state.txCalls.length = 0;
    state.mockControl.rollbackThrows = true;
    await expect(
      withTransaction(async () => {
        throw new AppError("VALIDATION", "bad input");
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(state.txCalls).toEqual(["begin", "rollback"]);
  });

  it("maps THROW 50001..50999 to typed AppError and masks unexpected errors as INTERNAL", async () => {
    state.mockControl.executeImpl = async () => {
      throw new state.RequestError("CONFLICT:stale row", "EREQUEST", 50002);
    };
    await expect(execProc("dbo.usp_Update")).rejects.toMatchObject({
      code: "CONFLICT",
    });

    state.mockControl.executeImpl = async () => {
      throw new Error("raw driver detail");
    };
    await expect(execProc("dbo.usp_Update")).rejects.toMatchObject({
      code: "INTERNAL",
      message: "Database operation failed",
    });
  });

  it("attempts recovery on unreachable connect and fails with DatabaseUnavailableError when down", async () => {
    state.mockControl.connectImpl = async () => {
      throw new state.ConnectionError("Cannot connect", "ESOCKET");
    };
    state.mockControl.recoverResult = false;
    await expect(execProc("dbo.usp_Ping")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(recoverDatabase).toHaveBeenCalledTimes(1);

    // ELOGIN is NOT treated as unreachable on the request path.
    const loginErr = new state.ConnectionError("Login failed", "ELOGIN");
    expect(isUnreachable(loginErr)).toBe(false);
  });

  it("logs slow queries exceeding threshold as structured JSON telemetry", async () => {
    const origNow = performance.now.bind(performance);
    let calls = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      calls += 1;
      return calls === 1 ? 1000 : 1750;
    });
    await execProc("dbo.usp_Slow_Report");
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"event":"db.slow_query"'));
    expect(origNow()).toBeGreaterThan(0);
  });

  it("evicts poisoned pool on error event and closes pools superseded mid-connect", async () => {
    await getPool();
    expect(state.mockControl.connectCount).toBe(1);

    // Triggering pool error evicts the active pool so subsequent calls reconnect cleanly.
    state.handlers.error?.(new Error("connection dropped"));
    expect(state.mockControl.closeCount).toBe(1);
    expect(getDbPoolMetrics().connected).toBe(false);

    await getPool();
    expect(state.mockControl.connectCount).toBe(2);
    await closePool();

    // closePool() during an in-flight connect still closes the late connection when it resolves.
    let releaseConnect!: () => void;
    state.mockControl.connectImpl = () =>
      new Promise<void>((resolve) => {
        releaseConnect = resolve;
      });
    const pendingPool = getPool();
    expect(getDbPoolMetrics().connecting).toBe(true);
    const closing = closePool();
    releaseConnect();
    await Promise.all([closing, pendingPool]);
    expect(getDbPoolMetrics().connected).toBe(false);
    expect(state.mockControl.closeCount).toBeGreaterThanOrEqual(2);
  });
});
