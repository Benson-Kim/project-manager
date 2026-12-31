import { generateKeyPairSync, randomBytes, sign } from "crypto";
import { describe, expect, it, vi } from "vitest";
import {
  allowsChanges,
  createLicenceGate,
  GATE_CACHE_FOR,
  gateEnv,
  licenceStatus,
  type GateEnv,
} from "../gate";
import { sealMark, sealStateMac, sealUsage, trustedNow } from "../policy";
import type { StoredLicence } from "../repository";

vi.mock("@/lib/db", () => ({ execProc: vi.fn() }));

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 17);
const machine = "b".repeat(64);
const licenceId = "L".repeat(22);
const pair = generateKeyPairSync("ed25519");
const keys = { k1: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
const markKey = randomBytes(32);
const signDoc = (body: object) => {
  const claims = {
    typ: "nonce" in body ? "checkin" : "licence",
    aud: "modulus-desktop",
    iss: "modulus-licence-service",
  };
  const payload = Buffer.from(JSON.stringify({ v: 1, ...claims, ...body })).toString("base64url");
  return {
    kid: "k1",
    payload,
    sig: sign(null, Buffer.from(payload, "ascii"), pair.privateKey).toString("base64url"),
  };
};
const licence = signDoc({
  licenceId,
  kind: "trial",
  machineHash: machine,
  startsAt: START,
  expiresAt: START + 14 * DAY,
  updatesUntil: null,
});
const checkInAt = (serverTime: number) =>
  signDoc({ licenceId, machineHash: machine, nonce: "n", serverTime, licence });
const env: GateEnv = { enforce: true, machineHash: machine, keys, markKey };

function gate(stored: StoredLicence | null, wall: () => number, options: { env?: GateEnv } = {}) {
  const read = vi.fn(async () => stored);
  return { read, status: createLicenceGate({ env: () => options.env ?? env, read, wall }) };
}

const enforcedEnv = (vars: Record<string, string | undefined>) => {
  const all: Record<string, string | undefined> = {
    PM_LICENCE_ENFORCE: "1",
    PM_LICENCE_MACHINE: machine,
    PM_LICENCE_PUBLIC_KEYS: JSON.stringify(keys),
    PM_LICENCE_MARK_KEY: markKey.toString("base64url"),
    ...vars,
  };
  return gateEnv(all as NodeJS.ProcessEnv);
};

describe("licence gate", () => {
  it("is off without reading the database when the build does not enforce licensing", async () => {
    const { read, status } = gate(null, () => START, { env: gateEnv({} as NodeJS.ProcessEnv) });
    expect(await status()).toBe("off");
    expect(read).not.toHaveBeenCalled();
  });

  it("treats an enforcing install with no stored licence as unlicensed", async () => {
    expect(await gate(null, () => START).status()).toBe("unlicensed");
  });

  it("allows changes during a trial with a recent check-in and forwards userKey to reader", async () => {
    const wall = START + 2 * DAY;
    const stored = {
      licence,
      checkIn: checkInAt(wall - 1000),
      mark: sealMark(wall - 1000, markKey),
    };
    const { read, status } = gate(stored, () => wall, {
      env: { ...env, userKey: "win-user-hash" },
    });
    expect(await status()).toBe("active");
    expect(read).toHaveBeenCalledWith(machine, "win-user-hash");
  });

  it("asks a trial to reconnect when its time mark was tampered with", async () => {
    const wall = START + 2 * DAY;
    const stored = {
      licence,
      checkIn: checkInAt(wall - 1000),
      mark: { at: wall, mac: "x".repeat(43) },
    };
    expect(await gate(stored, () => wall).status()).toBe("reconnect");
  });

  it("asks a trial to reconnect after a day without a check-in", async () => {
    const wall = START + 3 * DAY;
    const stored = {
      licence,
      checkIn: checkInAt(START + DAY),
      mark: sealMark(START + DAY, markKey),
    };
    expect(await gate(stored, () => wall).status()).toBe("reconnect");
  });

  it("keeps an ended trial expired when the clock is set back before its end", async () => {
    const stored = {
      licence,
      checkIn: checkInAt(START + 13 * DAY),
      mark: sealMark(START + 15 * DAY, markKey),
    };
    expect(await gate(stored, () => START + 2 * DAY).status()).toBe("expired");
  });

  it("ignores a licence signed by another key", async () => {
    const other = generateKeyPairSync("ed25519");
    const forged = {
      ...licence,
      sig: sign(null, Buffer.from(licence.payload, "ascii"), other.privateKey).toString(
        "base64url",
      ),
    };
    expect(await gate({ licence: forged, checkIn: null, mark: null }, () => START).status()).toBe(
      "unlicensed",
    );
  });

  it("reuses a result for a short while and reads again when the clock moves back", async () => {
    let wall = START + 2 * DAY;
    const stored = { licence, checkIn: checkInAt(wall), mark: sealMark(wall, markKey) };
    const { read, status } = gate(stored, () => wall);
    await status();
    wall += GATE_CACHE_FOR - 1;
    await status();
    expect(read).toHaveBeenCalledTimes(1);
    wall -= DAY;
    await status();
    expect(read).toHaveBeenCalledTimes(2);
    wall += DAY + GATE_CACHE_FOR;
    await status();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("does not cache a failed read", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(null);
    const status = createLicenceGate({ env: () => env, read, wall: () => START });
    await expect(status()).rejects.toThrow("down");
    expect(await status()).toBe("unlicensed");
  });

  it("stops allowing changes when the trial ends, not a cache period later", async () => {
    let wall = START + 14 * DAY - 5000;
    const stored = { licence, checkIn: checkInAt(wall - 1000), mark: sealMark(wall, markKey) };
    const { read, status } = gate(stored, () => wall);
    expect(await status()).toBe("active");
    wall += 5000;
    expect(await status()).toBe("expired");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads again after a refusal, so a code redeemed in the meantime counts at once", async () => {
    const wall = START + 2 * DAY;
    let stored: StoredLicence | null = null;
    const status = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => wall,
    });
    expect(await status()).toBe("unlicensed");
    stored = { licence, checkIn: checkInAt(wall), mark: sealMark(wall, markKey) };
    expect(await status()).toBe("active");
  });

  it("shares one database read between requests that arrive together", async () => {
    const wall = START + 2 * DAY;
    const stored = { licence, checkIn: checkInAt(wall), mark: sealMark(wall, markKey) };
    const { read, status } = gate(stored, () => wall);
    const all = await Promise.all(Array.from({ length: 10 }, () => status()));
    expect(new Set(all)).toEqual(new Set(["active"]));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads again after invalidate, so a revoked licence stops counting at once", async () => {
    const wall = START + 2 * DAY;
    let stored: StoredLicence | null = {
      licence,
      checkIn: checkInAt(wall),
      mark: sealMark(wall, markKey),
    };
    const status = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => wall,
    });
    expect(await status()).toBe("active");
    stored = null;
    expect(await status()).toBe("active");
    status.invalidate();
    expect(await status()).toBe("unlicensed");
  });

  it("keeps the highest time mark it has seen when an older state is restored", async () => {
    const wall = START + 2 * DAY;
    let stored: StoredLicence = {
      licence,
      checkIn: checkInAt(START + 13 * DAY),
      mark: sealMark(START + 15 * DAY, markKey),
    };
    const status = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => wall,
    });
    expect(await status()).toBe("expired");
    stored = { licence, checkIn: checkInAt(wall), mark: sealMark(wall - DAY, markKey) };
    status.invalidate();
    expect(await status()).toBe("expired");
  });

  it("lets only a newer signed check-in bring the time mark back down", async () => {
    const real = START + 2 * DAY;
    const at = (serverTime: number, mark: number) => ({
      licence,
      checkIn: checkInAt(serverTime),
      mark: sealMark(mark, markKey),
    });
    let stored: StoredLicence = at(START + DAY, START + 5 * DAY);
    const status = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => real,
    });
    const read = async (next: StoredLicence) => {
      stored = next;
      status.invalidate();
      return status();
    };
    expect(await read(stored)).toBe("reconnect");
    // Older state put back, and the same check-in again: neither is newer than one seen.
    expect(await read(at(START, START))).toBe("reconnect");
    expect(await read(at(START + DAY, START + DAY))).toBe("reconnect");
    // Checked in since, with the mark already moved on past the check-in.
    expect(await read(at(real, real + 60_000))).toBe("active");
    // The same check-in again cannot take the mark below what was seen since.
    expect(await read(at(real, real + 3 * DAY))).toBe("reconnect");
    expect(await read(at(real, real))).toBe("reconnect");
  });

  it("enforces checkIn.usedMs and seenUsedMs floors and detects combined stateMac tampering", async () => {
    const wall = START + 2 * DAY;
    const usage = sealUsage(licenceId, 112 * 60 * 60 * 1000, markKey);
    const mark = sealMark(wall, markKey);
    const checkIn = signDoc({
      licenceId,
      machineHash: machine,
      nonce: "n",
      serverTime: wall,
      usedMs: 112 * 60 * 60 * 1000,
      licence,
    });
    let stored: StoredLicence = {
      licence,
      checkIn,
      mark,
      usage,
      stateMac: sealStateMac(licenceId, mark, usage, markKey),
    };
    const status = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => wall,
    });
    expect(await status()).toBe("expired");

    // Mixing an older usage (0ms) with newer mark invalidates stateMac -> expires/refuses changes
    const rolledBackUsage = sealUsage(licenceId, 0, markKey);
    stored = {
      licence,
      checkIn: checkInAt(wall),
      mark,
      usage: rolledBackUsage,
      stateMac: sealStateMac(licenceId, mark, usage, markKey),
    };
    status.invalidate();
    expect(await status()).toBe("expired");
  });
});

describe("licence status from the environment", () => {
  const wall = START + 2 * DAY;
  const stored = {
    licence,
    checkIn: checkInAt(wall - 1000),
    mark: sealMark(wall - 1000, markKey),
  };

  it("enforces and reads its keys when PM_LICENCE_ENFORCE is exactly 1", () => {
    const enforced = enforcedEnv({ PM_LICENCE_USER_KEY: "user-key-1" });
    expect(enforced.enforce).toBe(true);
    expect(enforced.userKey).toBe("user-key-1");
    expect(licenceStatus(enforced, stored, wall)).toBe("active");
  });

  it.each(["true", "0", " 1", "1 ", "yes", "", undefined])(
    "does not enforce when PM_LICENCE_ENFORCE is %j",
    (value) => {
      expect(enforcedEnv({ PM_LICENCE_ENFORCE: value }).enforce).toBe(false);
    },
  );

  it("is off whatever is stored when not enforcing", () => {
    const notEnforced = { ...env, enforce: false };
    expect(licenceStatus(notEnforced, null, wall)).toBe("off");
    expect(licenceStatus(notEnforced, stored, wall)).toBe("off");
  });

  it("treats an install without a machine id as unlicensed without reading the database", async () => {
    const noMachine = { ...env, machineHash: "" };
    const { read, status } = gate(stored, () => wall, { env: noMachine });
    expect(await status()).toBe("unlicensed");
    expect(read).not.toHaveBeenCalled();
    expect(licenceStatus(noMachine, stored, wall)).toBe("unlicensed");
  });

  it.each([
    "not json",
    "null",
    "[]",
    JSON.stringify([keys.k1]),
    JSON.stringify({ k1: 5 }),
    undefined,
  ])("treats a valid licence as unlicensed when the public keys are %j", (raw) => {
    const badKeys = enforcedEnv({ PM_LICENCE_PUBLIC_KEYS: raw });
    expect(badKeys.keys).toEqual({});
    expect(licenceStatus(badKeys, stored, wall)).toBe("unlicensed");
  });

  it.each([
    ["missing", undefined],
    ["another key", randomBytes(32).toString("base64url")],
  ])("asks a trial to reconnect when the mark key is %s", (_, markKeyVar) => {
    const status = licenceStatus(enforcedEnv({ PM_LICENCE_MARK_KEY: markKeyVar }), stored, wall);
    expect(status).toBe("reconnect");
  });

  const shortKey = randomBytes(31);
  it.each([
    ["missing", Buffer.alloc(0), undefined],
    ["empty", Buffer.alloc(0), ""],
    ["31 bytes", shortKey, shortKey.toString("base64url")],
  ] as const)(
    "asks a trial to reconnect when its mark was sealed with a short key (%s)",
    (_, sealKey, markKeyVar) => {
      const forged = { ...stored, mark: sealMark(wall - 1000, sealKey) };
      const status = licenceStatus(enforcedEnv({ PM_LICENCE_MARK_KEY: markKeyVar }), forged, wall);
      expect(status).toBe("reconnect");
    },
  );
});

describe("cracker break-tests", () => {
  const signWith = (
    privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"],
    kid: string,
    body: object,
  ) => {
    const claims = {
      typ: "nonce" in body ? "checkin" : "licence",
      aud: "modulus-desktop",
      iss: "modulus-licence-service",
    };
    const payload = Buffer.from(JSON.stringify({ v: 1, ...claims, ...body })).toString("base64url");
    return {
      kid,
      payload,
      sig: sign(null, Buffer.from(payload, "ascii"), privateKey).toString("base64url"),
    };
  };
  const perpetualFull = {
    licenceId,
    kind: "full",
    machineHash: machine,
    startsAt: START,
    expiresAt: null,
    updatesUntil: null,
  };

  it("ignores a self-issued perpetual full licence signed by another key", async () => {
    const attacker = generateKeyPairSync("ed25519");
    const forged = signWith(attacker.privateKey, "k1", perpetualFull);
    expect(
      await gate({ licence: forged, checkIn: null, mark: null }, () => START + 999 * DAY).status(),
    ).toBe("unlicensed");
  });

  it("ignores a fake server that signs with its own key id", async () => {
    const attacker = generateKeyPairSync("ed25519");
    const forged = signWith(attacker.privateKey, "evil", perpetualFull);
    expect(await gate({ licence: forged, checkIn: null, mark: null }, () => START).status()).toBe(
      "unlicensed",
    );
  });

  it("ignores a genuinely signed licence copied onto another machine", async () => {
    const elsewhere = signDoc({ ...perpetualFull, machineHash: "c".repeat(64) });
    expect(
      await gate({ licence: elsewhere, checkIn: null, mark: null }, () => START).status(),
    ).toBe("unlicensed");
  });

  it("keeps the trusted clock from falling below the monotonic anchor", () => {
    const anchor = { serverTime: START + 10 * DAY, monotonicAt: 1_000 };
    const now = trustedNow({
      wall: START - 50 * DAY,
      monotonic: 1_000 + 5 * 60_000,
      anchor,
      floors: [START + 9 * DAY],
    });
    expect(now).toBe(START + 10 * DAY + 5 * 60_000);
  });

  it("keeps the trusted clock at the highest floor when there is no anchor", () => {
    const now = trustedNow({
      wall: START - 50 * DAY,
      monotonic: 0,
      anchor: null,
      floors: [START + 12 * DAY, START + 3 * DAY],
    });
    expect(now).toBe(START + 12 * DAY);
  });
});

describe("allowsChanges", () => {
  it.each([
    ["active", true],
    ["off", true],
    ["expired", false],
    ["reconnect", false],
    ["unlicensed", false],
  ] as const)("%s allows changes: %s", (status, allowed) => {
    expect(allowsChanges(status)).toBe(allowed);
  });
});
