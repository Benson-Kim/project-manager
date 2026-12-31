import { randomBytes } from "crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }));
vi.mock("child_process", () => ({ execFile }));

import { hashMachineGuid, machineHashFor, readMachineHash } from "../licence/machine-id";
import { SealedStateFile, thisHost, type KeptMachine, type Sealer } from "../licence/state-file";

const GUID = "0f6c1c2e-1111-2222-3333-444455556666";

describe("readMachineHash", () => {
  beforeEach(() => {
    execFile.mockReset();
  });

  it("queries the Cryptography key with its backslashes and no shell", async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) =>
      cb(null, `    MachineGuid    REG_SZ    ${GUID}\r\n`),
    );
    await expect(readMachineHash()).resolves.toBe(hashMachineGuid(GUID));
    const [cmd, args, opts] = execFile.mock.calls[0];
    expect(cmd.toLowerCase()).toMatch(/\\system32\\reg\.exe$/);
    expect(args[1]).toBe("HKLM\\SOFTWARE\\Microsoft\\Cryptography");
    expect(opts.shell).toBeUndefined();
  });

  it("returns null when reg.exe fails", async () => {
    execFile.mockImplementation((_cmd, _args, _opts, cb) => cb(new Error("not found"), ""));
    await expect(readMachineHash()).resolves.toBeNull();
  });
});

describe("a PC whose id cannot always be read", () => {
  beforeEach(() => {
    execFile.mockReset();
  });

  it("is asked again before it is given up on", async () => {
    execFile
      .mockImplementationOnce((_cmd, _args, _opts, cb) => cb(new Error("busy"), ""))
      .mockImplementationOnce((_cmd, _args, _opts, cb) => cb(new Error("busy"), ""))
      .mockImplementation((_cmd, _args, _opts, cb) => cb(null, `MachineGuid REG_SZ ${GUID}`));
    await expect(readMachineHash()).resolves.toBe(hashMachineGuid(GUID));
    expect(execFile).toHaveBeenCalledTimes(3);
  });

  it("is not waited for longer than the time limit when reg.exe hangs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    execFile.mockImplementation((_cmd, _args, opts, cb) => {
      vi.setSystemTime(Date.now() + opts.timeout);
      cb(new Error("timed out"), "");
    });
    await expect(readMachineHash()).resolves.toBeNull();
    expect(execFile.mock.calls.map(([, , opts]) => opts.timeout)).toEqual([5000]);
    vi.useRealTimers();
  });

  it("counts a reg.exe that cannot be started as a failed attempt", async () => {
    const blocked = () => {
      throw new Error("spawn EPERM");
    };
    execFile
      .mockImplementationOnce(blocked)
      .mockImplementation((_cmd, _args, _opts, cb) => cb(null, `MachineGuid REG_SZ ${GUID}`));
    await expect(readMachineHash()).resolves.toBe(hashMachineGuid(GUID));
    execFile.mockImplementation(blocked);
    const saved = stateFile({ hash: id, host: thisHost() });
    await expect(machineHashFor(new SealedStateFile(saved, plain))).resolves.toBe(id);
  });

  const plain: Sealer = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (sealed) => sealed.toString(),
  };
  const unreadable: Sealer = {
    ...plain,
    decryptString: () => {
      throw new Error("not now");
    },
  };

  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  function stateFile(machine?: KeptMachine) {
    const dir = mkdtempSync(join(tmpdir(), "licence-machine-"));
    dirs.push(dir);
    const file = join(dir, "licence.bin");
    if (machine) {
      const markKey = randomBytes(32).toString("base64url");
      writeFileSync(file, JSON.stringify({ markKey, machine }));
    }
    return file;
  }

  const id = hashMachineGuid(GUID);
  const failed = async () => null;

  it("uses the id saved with its licence, on that PC only", async () => {
    const here = stateFile({ hash: id, host: thisHost() });
    const copied = stateFile({ hash: id, host: `not-${thisHost()}` });
    await expect(machineHashFor(new SealedStateFile(here, plain), failed)).resolves.toBe(id);
    await expect(machineHashFor(new SealedStateFile(copied, plain), failed)).resolves.toBeNull();
  });

  it("leaves a file it cannot read exactly as it was", async () => {
    const file = stateFile({ hash: id, host: thisHost() });
    const before = readFileSync(file, "utf8");
    const store = new SealedStateFile(file, unreadable);
    await expect(machineHashFor(store, failed)).resolves.toBeNull();
    await expect(machineHashFor(store, async () => "b".repeat(64))).resolves.toBe("b".repeat(64));
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("creates no file of its own", async () => {
    const file = stateFile();
    await machineHashFor(new SealedStateFile(file, plain), async () => id);
    expect(existsSync(file)).toBe(false);
  });
});
