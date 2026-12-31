import { generateKeyPairSync, randomBytes, sign } from "crypto";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { hostname, tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLicenceGate, gateEnv } from "../../src/lib/licence/gate";
import type { KeptMark } from "../licence/kept";
import { badgeFor, statusText } from "../licence/licence-text";
import { LicenceManager, type MirroredState } from "../licence/manager";
import { startLicence } from "../licence/start";
import { SealedStateFile, type LicenceState } from "../licence/state-file";
import { licenceView } from "../licence/view";

const PC = "a".repeat(64);
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 10);
const KEPT_TEXT = "This copy was in use before trials started and keeps full use.";

const fake = vi.hoisted(() => ({
  build: { enforce: false, beta: false },
  machineHash: null as string | null,
  meterFails: false,
  db: { user: true, licensed: false, kept: false, markFails: false, asked: 0 },
}));

vi.mock("@/lib/db", () => ({ execProc: vi.fn() }));
vi.mock("electron", () => ({
  app: { on: vi.fn(), off: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null },
  powerMonitor: { getSystemIdleTime: () => 0 },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(plain),
    decryptString: (sealed: Buffer) => sealed.toString(),
  },
}));
vi.mock("../licence/keys", () => ({
  LICENCE_BUILD: fake.build,
  LICENCE_PUBLIC_KEYS: {},
  LICENCE_SERVICE_URL: "",
}));
vi.mock("../licence/machine-id", () => ({ machineHashFor: async () => fake.machineHash }));
vi.mock("../licence/usage-meter", () => ({
  startUsageMeter: () => {
    if (fake.meterFails) throw new Error("no meter");
    return () => undefined;
  },
}));
vi.mock("../user-sid", () => ({ currentAccountUserSid: async () => "S-1-5-21-1" }));
// The database, keeping the rule of internal.usp_LicenceKept_Record (db/tests holds the real one).
vi.mock("../db", () => {
  const run = async (procedure: string) => {
    const { db } = fake;
    if (procedure.includes("LicenceKept")) {
      db.asked++;
      if (db.markFails) throw new Error("database is offline");
      if (procedure.endsWith("Record") && db.user && !db.licensed) db.kept = true;
      return { recordset: [{ Kept: db.kept }] };
    }
    if (procedure.endsWith("usp_Licence_Save")) db.licensed = true;
    return { recordset: [] };
  };
  const request = { input: () => request, execute: run };
  return {
    connect: async () => ({ request: () => request, close: async () => undefined }),
    sql: { Char: () => "char", NVarChar: () => "nvarchar", Bit: "bit", MAX: 0 },
  };
});

const pair = generateKeyPairSync("ed25519");
const keys = { k1: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
const licenceOf = (kind: "trial" | "free" | "full", expiresAt: number | null) => {
  const claims = { v: 1, typ: "licence", aud: "modulus-desktop", iss: "modulus-licence-service" };
  const body = { licenceId: "L".repeat(22), kind, machineHash: PC, startsAt: NOW - DAY };
  const payload = Buffer.from(
    JSON.stringify({ ...claims, ...body, expiresAt, updatesUntil: NOW - DAY }),
  ).toString("base64url");
  const sig = sign(null, Buffer.from(payload, "ascii"), pair.privateKey).toString("base64url");
  return { kid: "k1", payload, sig };
};

const emptyState = (more: Partial<LicenceState> = {}): LicenceState => ({
  licence: null,
  checkIn: null,
  mark: null,
  usage: null,
  markKey: randomBytes(32).toString("base64url"),
  ...more,
});
const sealedFor = (hash: string) => ({ hash, host: hostname().toLowerCase() });

function memoryStore(initial: Partial<LicenceState> = {}) {
  let state = emptyState(initial);
  return {
    read: () => state,
    write: (next: LicenceState) => void (state = next),
    peek: () => state,
  };
}

function memoryMark(kept = false) {
  const db = { kept, licensed: false, fails: false };
  const mark: KeptMark = {
    read: async () => {
      if (db.fails) throw new Error("database is offline");
      return db.kept;
    },
    record: async () => {
      if (!db.licensed) db.kept = true;
    },
  };
  return { db, mark };
}

function managerOf(options: {
  mark: KeptMark | null;
  store?: ReturnType<typeof memoryStore>;
  written?: MirroredState[];
}) {
  return new LicenceManager({
    enforce: true,
    keys,
    machineHash: PC,
    store: options.store ?? memoryStore(),
    mirror: {
      read: async () => null,
      write: async (next) => void options.written?.push(next),
    },
    service: null,
    kept: options.mark,
    wall: () => NOW,
  });
}

const dirs: string[] = [];
function folder(manifest: object | null, state?: LicenceState): string {
  const dir = mkdtempSync(join(tmpdir(), "licence-kept-"));
  dirs.push(dir);
  if (manifest) writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
  if (state) writeFileSync(join(dir, "licence.bin"), JSON.stringify(state));
  return dir;
}

const stops: (() => void)[] = [];
async function start(dir: string) {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const setup = await startLicence({
    target: { database: "Modulus" } as Parameters<typeof startLicence>[0]["target"],
    userData: dir,
    appPath: dir,
    log: log as unknown as Parameters<typeof startLicence>[0]["log"],
  });
  stops.push(setup.stop);
  return setup;
}
const sealedCopy = (dir: string) =>
  new SealedStateFile(join(dir, "licence.bin"), {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain),
    decryptString: (sealed) => sealed.toString(),
  }).read().keptUse;

const OFF = {};
const CHECKING = { licensing: "enforce" };

beforeEach(() => {
  Object.assign(fake.build, { enforce: false, beta: false });
  Object.assign(fake.db, { user: true, licensed: false, kept: false, markFails: false, asked: 0 });
  fake.machineHash = PC;
  fake.meterFails = false;
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

describe("a build that does not check its licence", () => {
  it("marks an installation in use, which then keeps full use once checking starts", async () => {
    const dir = folder(OFF);
    await start(dir);
    expect(fake.db.kept).toBe(true);

    writeFileSync(join(dir, "package.json"), JSON.stringify(CHECKING));
    const setup = await start(dir);
    expect(setup.manager?.status()).toBe("active");
    expect(setup.server.kept).toBe(true);
    expect(sealedCopy(dir)).toEqual(sealedFor(PC));
  });

  it("does not turn a trial into full use after going back a version", async () => {
    await start(folder(OFF, emptyState({ licence: licenceOf("trial", NOW + DAY) })));
    expect(fake.db.kept).toBe(false);
  });

  it("marks the database again after a restore", async () => {
    const setup = await start(folder(OFF));
    fake.db.kept = false;
    await setup.restored(true);
    expect(fake.db.kept).toBe(true);
  });
});

describe("a checking build at start-up", () => {
  it("never makes the mark itself", async () => {
    const setup = await start(folder(CHECKING));
    expect(setup.manager?.kept).toBe(false);
    expect(setup.server.kept).toBe(false);
    expect(fake.db.kept).toBe(false);
  });

  it("counts a mark that cannot be read as kept for this run, and saves nothing", async () => {
    fake.db.markFails = true;
    const dir = folder(CHECKING);
    const setup = await start(dir);
    expect(setup.server.kept).toBe(true);
    expect(sealedCopy(dir)).toBeUndefined();
    expect(fake.db.kept).toBe(false);
  });

  it("ignores the mark in a beta build", async () => {
    fake.db.kept = true;
    const setup = await start(folder({ ...CHECKING, channel: "beta" }));
    expect(setup.manager?.status()).toBe("unlicensed");
    expect(setup.server.kept).toBe(false);
    expect(fake.db.asked).toBe(0);
  });

  it("keeps checking, and keeps the kept, when package.json cannot be read", async () => {
    fake.build.enforce = true;
    fake.db.kept = true;
    const setup = await start(folder(null));
    expect(setup.server).toMatchObject({ enforce: true, kept: true });
  });

  it.each(["noMachine", "startFailed"])("honours the mark when it ends in %s", async (problem) => {
    fake.machineHash = problem === "noMachine" ? null : PC;
    fake.meterFails = problem === "startFailed";
    expect((await start(folder(CHECKING))).problem).toBe(problem);

    fake.db.kept = true;
    const kept = await start(folder(CHECKING));
    expect(kept.server.kept).toBe(true);
    expect(kept.problem).toBeUndefined();
  });

  it("honours the sealed copy on a PC whose id cannot be read", async () => {
    fake.machineHash = null;
    const setup = await start(folder(CHECKING, emptyState({ keptUse: sealedFor(PC) })));
    expect(setup.server.kept).toBe(true);
    expect(fake.db.kept).toBe(true);
  });
});

describe("the two copies of the mark", () => {
  it("brings the mark back into a fresh database from the sealed file", async () => {
    const { db, mark } = memoryMark(false);
    const manager = managerOf({ mark, store: memoryStore({ keptUse: sealedFor(PC) }) });
    expect(await manager.start()).toBe("active");
    expect(db.kept).toBe(true);
  });

  it("gives a second Windows user the database's mark", async () => {
    const store = memoryStore();
    const manager = managerOf({ mark: memoryMark(true).mark, store });
    expect(await manager.start()).toBe("active");
    expect(store.peek().keptUse).toEqual(sealedFor(PC));
  });

  it("is new when both copies are gone", async () => {
    const manager = managerOf({ mark: memoryMark(false).mark });
    expect(await manager.start()).toBe("unlicensed");
  });

  it("does not take a copy sealed for another PC", async () => {
    const store = memoryStore({ keptUse: sealedFor("b".repeat(64)) });
    const manager = managerOf({ mark: memoryMark(false).mark, store });
    expect(await manager.start()).toBe("unlicensed");
  });

  it("leaves a trial user who deleted the database on the trial", async () => {
    const { db, mark } = memoryMark(false);
    const store = memoryStore({ licence: licenceOf("trial", NOW + DAY) });
    const manager = managerOf({ mark, store });
    expect(await manager.start()).toBe("reconnect");
    expect(db.kept).toBe(false);
  });
});

describe("a kept installation that enters a code", () => {
  const started = async (licence: ReturnType<typeof licenceOf>) => {
    const manager = managerOf({ mark: memoryMark(true).mark, store: memoryStore({ licence }) });
    await manager.start();
    return manager;
  };

  it("follows a licence in force, and is offered every update all the same", async () => {
    const manager = await started(licenceOf("free", null));
    const view = licenceView(manager);
    expect(view.kept).toBeUndefined();
    expect(statusText(view)).toBe("Free licence.");
    expect(view.updatesUntil).toBeNull();
    expect(manager.updateLicence()).toBeNull();
  });

  it("is kept again once that licence has ended", async () => {
    const manager = await started(licenceOf("full", NOW - 1));
    const view = licenceView(manager);
    expect(manager.status()).toBe("active");
    expect(statusText(view)).toBe(KEPT_TEXT);
    expect(badgeFor(view)).toBeNull();
  });

  it("is told to the web server only by the app's own value", () => {
    expect(gateEnv({ PM_LICENCE_KEPT: "1" } as never).kept).toBe(true);
    expect(gateEnv({ PM_LICENCE_KEPT: "" } as never).kept).toBe(false);
  });

  it("is judged the same by the web server", async () => {
    const gate = createLicenceGate({
      env: () => ({ enforce: true, machineHash: PC, keys, markKey: randomBytes(32), kept: true }),
      read: async () => {
        throw new Error("database is offline");
      },
      wall: () => NOW,
    });
    const manager = await started(licenceOf("trial", NOW - 1));
    expect(manager.status()).toBe("active");
    expect(await gate()).toBe("active");
  });
});

describe("after a restore", () => {
  const licensed = async (mark: KeptMark, written: MirroredState[]) => {
    const manager = managerOf({
      mark,
      written,
      store: memoryStore({ licence: licenceOf("full", null) }),
    });
    await manager.start();
    written.length = 0;
    return manager;
  };

  it("writes no licence row into a database whose upgrade failed, until a restart", async () => {
    const written: MirroredState[] = [];
    const manager = await licensed(memoryMark().mark, written);
    await manager.afterRestore(false);
    await manager.refreshMark();
    await manager.checkIn();
    await manager.flushAfterRestore();
    expect(written).toEqual([]);
  });

  it("writes it back into an upgraded database", async () => {
    const written: MirroredState[] = [];
    const manager = await licensed(memoryMark().mark, written);
    await manager.afterRestore(true);
    expect(written).toHaveLength(1);
  });

  it("reads the mark again", async () => {
    const { db, mark } = memoryMark(false);
    const manager = managerOf({ mark });
    await manager.start();
    db.kept = true;
    await manager.afterRestore(true);
    expect(manager.kept).toBe(true);
  });
});
