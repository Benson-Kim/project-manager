import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ inputs: [] as [string, unknown][], proc: "", closed: 0 }));
const pool = vi.hoisted(() => {
  const request = {
    input(name: string, _type: unknown, value: unknown) {
      calls.inputs.push([name, value]);
      return request;
    },
    execute: vi.fn(async (proc: string) => {
      calls.proc = proc;
      return {
        recordset: [
          {
            State: JSON.stringify({ licence: { a: 1 }, checkIn: { s: 2 } }),
            UserState: JSON.stringify({ mark: { at: 5 }, usage: null, stateMac: "m" }),
          },
        ],
      };
    }),
  };
  return {
    request: () => request,
    close: vi.fn(async () => {
      calls.closed++;
    }),
  };
});

vi.mock("../db", () => ({
  connect: vi.fn(async () => pool),
  sql: { Char: () => "char", NVarChar: () => "nvarchar", MAX: 0 },
}));

import { connect } from "../db";
import { SqlLicenceMirror } from "../licence/sql-mirror";

const target = { database: "ProjectManager" } as never;

describe("SqlLicenceMirror", () => {
  beforeEach(() => {
    calls.inputs.length = 0;
    calls.closed = 0;
  });

  it("reads machine state plus per-user state and fills missing parts with null", async () => {
    const mirror = new SqlLicenceMirror(target, "m".repeat(64), "user-key-1");
    await expect(mirror.read()).resolves.toEqual({
      licence: { a: 1 },
      checkIn: { s: 2 },
      mark: { at: 5 },
      usage: null,
      stateMac: "m",
    });
    expect(calls.proc).toBe("dbo.usp_Licence_Get");
    expect(calls.inputs).toEqual([
      ["MachineHash", "m".repeat(64)],
      ["UserKey", "user-key-1"],
    ]);
    expect(calls.closed).toBe(1);
  });

  it("saves machine and user JSON via internal.usp_Licence_Save and always closes the pool", async () => {
    const mirror = new SqlLicenceMirror(target, "m".repeat(64), "user-key-1");
    await mirror.write({ licence: 1, checkIn: null, mark: 2, usage: null, stateMac: "s" } as never);
    expect(calls.proc).toBe("internal.usp_Licence_Save");
    expect(calls.inputs).toEqual([
      ["MachineHash", "m".repeat(64)],
      ["State", '{"licence":1,"checkIn":null}'],
      ["UserKey", "user-key-1"],
      ["UserState", '{"mark":2,"usage":null,"stateMac":"s"}'],
    ]);
    expect(calls.closed).toBe(1);
  });

  it("gives up on a stuck request within seconds, for reads and writes", async () => {
    vi.mocked(connect).mockClear();
    const mirror = new SqlLicenceMirror(target, "m".repeat(64), "user-key-1");
    await mirror.read();
    await mirror.write({ licence: 1, checkIn: null, mark: 2, usage: null } as never);
    expect(vi.mocked(connect).mock.calls.map((call) => call[3])).toEqual([30_000, 30_000]);
  });
});
