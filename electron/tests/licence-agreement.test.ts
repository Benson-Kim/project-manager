import { generateKeyPairSync, randomBytes, sign } from "crypto";
import { describe, expect, it, vi } from "vitest";
import { createLicenceGate } from "../../src/lib/licence/gate";
import { LicenceManager, type LicenceService, type MirroredState } from "../licence/manager";
import type { LicenceStatus } from "../licence/policy";
import { LicenceServiceError } from "../licence/service-client";
import type { LicenceState } from "../licence/state-file";

vi.mock("@/lib/db", () => ({ execProc: vi.fn() }));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 10, 17);
const machine = "a".repeat(64);
const licenceId = "L".repeat(22);
const pair = generateKeyPairSync("ed25519");
const keys = { k1: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };

const signDoc = (typ: "licence" | "checkin", body: object) => {
  const claims = { v: 1, typ, aud: "modulus-desktop", iss: "modulus-licence-service" };
  const payload = Buffer.from(JSON.stringify({ ...claims, ...body })).toString("base64url");
  const sig = sign(null, Buffer.from(payload, "ascii"), pair.privateKey).toString("base64url");
  return { kid: "k1", payload, sig };
};

const licenceOf = (kind: "trial" | "free" | "full", expiresAt: number | null) =>
  signDoc("licence", {
    licenceId,
    kind,
    machineHash: machine,
    startsAt: START,
    expiresAt,
    updatesUntil: null,
  });
const trial = licenceOf("trial", START + 14 * DAY);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

type UserRow = Pick<MirroredState, "mark" | "usage" | "stateMac">;

/** The database copy, replacing rows as internal.usp_Licence_Save does. */
function database() {
  let machineRow: Pick<MirroredState, "licence" | "checkIn"> | null = null;
  const users = new Map<string, UserRow>();
  const at = (row: UserRow) => row.mark?.at ?? -1;
  return {
    read: (user: string): MirroredState | null =>
      machineRow && {
        ...machineRow,
        mark: users.get(user)?.mark ?? null,
        usage: users.get(user)?.usage ?? null,
        stateMac: users.get(user)?.stateMac ?? null,
      },
    write(user: string, next: MirroredState, force = false) {
      const { licence, checkIn, ...row } = next;
      machineRow = { licence, checkIn };
      const held = users.get(user);
      if (force || !held || at(held) <= at(row)) users.set(user, row);
    },
    restore(user: string, old: MirroredState | null) {
      users.clear();
      machineRow = null;
      if (old) this.write(user, old, true);
    },
  };
}

const emptyState = (): LicenceState => ({
  licence: null,
  checkIn: null,
  mark: null,
  usage: null,
  markKey: randomBytes(32).toString("base64url"),
});

/** One Windows user on a PC: the manager, the database copy, and the web server's gate on it. */
function pc(licence = trial, db = database(), user = "first") {
  // `monotonic` is the time that really passed; `wall` is what the PC's clock says.
  const clock = { wall: START + DAY, monotonic: 0 };
  const network = { up: true };
  let state = emptyState();
  const mirror = {
    read: async () => db.read(user),
    write: vi.fn(async (next: MirroredState, opts?: { forceUserReplace?: boolean }) =>
      db.write(user, next, opts?.forceUserReplace),
    ),
  };
  const service: LicenceService = {
    post: async (_path, body) => {
      if (!network.up) throw new LicenceServiceError("offline");
      const serverTime = START + DAY + clock.monotonic;
      return signDoc("checkin", { ...body, serverTime, licence });
    },
  };
  const start = async () => {
    const manager = new LicenceManager({
      enforce: true,
      keys,
      machineHash: machine,
      store: { read: () => state, write: (next) => void (state = next) },
      mirror,
      service,
      wall: () => clock.wall,
      monotonic: () => clock.monotonic,
    });
    await manager.start();
    const gate = createLicenceGate({
      env: () => ({
        enforce: true,
        machineHash: machine,
        keys,
        markKey: Buffer.from(manager.markKey, "base64url"),
      }),
      read: async () => db.read(user),
      wall: () => clock.wall,
    });
    /** What the window says and what the web server's write gate says. */
    const both = async () => {
      gate.invalidate();
      return [manager.status(), await gate()];
    };
    return { manager, both };
  };
  return {
    clock,
    network,
    mirror,
    start,
    later: (ms: number) => {
      clock.wall += ms;
      clock.monotonic += ms;
    },
    loseStateFile: () => void (state = emptyState()),
    restoreDatabase: (old: MirroredState | null) => db.restore(user, old),
  };
}

/** A PC that holds `licence` and has checked in once. */
async function licensed(licence = trial) {
  const machinePc = pc(licence);
  const app = await machinePc.start();
  await app.manager.adopt(licence);
  return { machinePc, app };
}

const agreed = (status: string) => [status, status];
/** Both refuse changes; the window names the clock, which the web server cannot tell. */
const CLOCK_AHEAD = ["reconnect", "expired"];

const ENDING = [
  ["trial", trial, 15 * DAY],
  ["subscription", licenceOf("full", START + 40 * DAY), 41 * DAY],
] as const;

describe("the Licence window and the web server agree", () => {
  it("before any licence, and writes no database row without one", async () => {
    const machinePc = pc();
    const app = await machinePc.start();
    await app.manager.flushAfterRestore();
    expect(await app.both()).toEqual(agreed("unlicensed"));
    expect(machinePc.mirror.write).not.toHaveBeenCalled();
  });

  it("through a trial's last day, offline, to its end and after a restart", async () => {
    const { machinePc, app } = await licensed();
    machinePc.network.up = false;
    expect(await app.both()).toEqual(agreed("active"));
    machinePc.later(23 * HOUR);
    expect(await app.both()).toEqual(agreed("active"));
    machinePc.later(2 * HOUR);
    expect(await app.both()).toEqual(agreed("reconnect"));
    machinePc.later(13 * DAY);
    expect(await app.both()).toEqual(agreed("expired"));
    expect(await (await machinePc.start()).both()).toEqual(agreed("expired"));
  });

  it.each(ENDING)("on the real end of a %s, offline and online", async (_, licence, after) => {
    const { machinePc, app } = await licensed(licence);
    machinePc.network.up = false;
    machinePc.later(after);
    expect(await app.both()).toEqual(agreed("expired"));
    machinePc.network.up = true;
    await app.manager.checkIn();
    expect(await app.both()).toEqual(agreed("expired"));
  });

  it.each(ENDING)(
    "that a %s has not ended when the clock is moved past its end while open",
    async (_, licence) => {
      const { machinePc, app } = await licensed(licence);
      machinePc.clock.wall += 60 * DAY;
      expect(await app.both()).toEqual(CLOCK_AHEAD);
      expect(await app.manager.checkIn()).toBe("reconnect");
      machinePc.clock.wall -= 60 * DAY;
      expect(await app.both()).toEqual(agreed("active"));
    },
  );

  it.each(ENDING)(
    "that a %s has not ended once checked, when started with the clock past its end",
    async (_, licence) => {
      const { machinePc } = await licensed(licence);
      machinePc.clock.wall += 60 * DAY;
      machinePc.network.up = false;
      const app = await machinePc.start();
      // Offline, the PC's clock is all there is to start from.
      expect(await app.both()).toEqual(agreed("expired"));
      machinePc.network.up = true;
      await app.manager.checkIn();
      expect(await app.both()).toEqual(CLOCK_AHEAD);
      machinePc.clock.wall -= 60 * DAY;
      expect(await app.both()).toEqual(agreed("active"));
    },
  );

  it("as soon as the hours are used up, whatever the clock says", async () => {
    const { machinePc, app } = await licensed();
    app.manager.recordUse(112 * HOUR);
    await settle();
    expect(await app.both()).toEqual(agreed("expired"));
    machinePc.clock.wall += 60 * DAY;
    expect(await app.both()).toEqual(agreed("expired"));
  });

  it("when the clock is moved forward and put right again", async () => {
    const { machinePc, app } = await licensed();
    machinePc.clock.wall += 3 * DAY;
    expect(await app.both()).toEqual(agreed("reconnect"));
    await app.manager.refreshMark();
    machinePc.clock.wall -= 3 * DAY;
    expect(await app.both()).toEqual(agreed("active"));
  });

  it("after a check-in heals a fast clock's mark that has since moved on", async () => {
    const { machinePc } = await licensed();
    machinePc.network.up = false;
    machinePc.clock.wall += 3 * DAY;
    const app = await machinePc.start();
    machinePc.later(5 * 60_000);
    await app.manager.refreshMark();
    expect(await app.both()).toEqual(agreed("reconnect"));
    machinePc.clock.wall -= 3 * DAY;
    machinePc.network.up = true;
    await app.manager.checkIn();
    machinePc.later(6 * 60_000);
    await app.manager.refreshMark();
    expect(await app.both()).toEqual(agreed("active"));
  });

  it("on refusing changes when an ended trial's clock is turned back offline", async () => {
    const { machinePc, app } = await licensed();
    machinePc.network.up = false;
    machinePc.later(15 * DAY);
    await app.manager.refreshMark();
    machinePc.clock.wall = START + DAY;
    // The service never saw the end, so this cannot be told from a clock that once ran ahead.
    expect(await app.both()).toEqual(CLOCK_AHEAD);
    expect(await (await machinePc.start()).both()).toEqual(CLOCK_AHEAD);
  });

  it("that an ended trial stays ended once checked, when the clock is turned back", async () => {
    const { machinePc, app } = await licensed();
    machinePc.later(15 * DAY);
    await app.manager.checkIn();
    machinePc.clock.wall = START + DAY;
    expect(await app.both()).toEqual(agreed("expired"));
    machinePc.network.up = false;
    expect(await (await machinePc.start()).both()).toEqual(agreed("expired"));
  });

  it.each(ENDING)(
    "on not calling a %s ended once a fast clock is put right offline",
    async (_, licence) => {
      const { machinePc } = await licensed(licence);
      machinePc.network.up = false;
      machinePc.clock.wall += 60 * DAY;
      const app = await machinePc.start();
      machinePc.later(5 * 60_000);
      await app.manager.refreshMark();
      expect(await app.both()).toEqual(agreed("expired"));
      machinePc.clock.wall -= 60 * DAY;
      expect(await app.both()).toEqual(CLOCK_AHEAD);
      expect(await (await machinePc.start()).both()).toEqual(CLOCK_AHEAD);
    },
  );

  it("after the forced write that follows a check-in fails", async () => {
    const { machinePc } = await licensed();
    machinePc.network.up = false;
    machinePc.clock.wall += 3 * DAY;
    const app = await machinePc.start();
    machinePc.later(5 * 60_000);
    await app.manager.refreshMark();
    machinePc.clock.wall -= 3 * DAY;
    machinePc.network.up = true;
    machinePc.mirror.write.mockRejectedValueOnce(new Error("database busy"));
    await app.manager.checkIn();
    machinePc.later(6 * 60_000);
    await app.manager.refreshMark();
    expect(await app.both()).toEqual(agreed("active"));
    machinePc.later(6 * 60_000);
    await app.manager.refreshMark();
    expect(machinePc.mirror.write.mock.lastCall?.[1]).toBeUndefined();
  });

  it("by writing the loaded state at the first chance in a run", async () => {
    const { machinePc } = await licensed();
    const app = await machinePc.start();
    machinePc.mirror.write.mockClear();
    await app.manager.refreshMark();
    await app.manager.refreshMark();
    expect(machinePc.mirror.write).toHaveBeenCalledTimes(1);
  });

  it("asks a trial to go online when the state file is gone and the clock is turned back", async () => {
    const { machinePc } = await licensed();
    machinePc.later(HOUR);
    await (await machinePc.start()).manager.refreshMark();
    machinePc.clock.wall = START + DAY;
    machinePc.loseStateFile();
    machinePc.network.up = false;
    const offline = await machinePc.start();
    expect(await offline.both()).toEqual(agreed("reconnect"));
    machinePc.network.up = true;
    await offline.manager.checkIn();
    expect(await offline.both()).toEqual(agreed("active"));
  });

  it.each(["full", "free"] as const)(
    "keeps a %s licence active offline when the state file is gone",
    async (kind) => {
      const { machinePc } = await licensed(licenceOf(kind, null));
      machinePc.loseStateFile();
      machinePc.network.up = false;
      machinePc.later(400 * DAY);
      expect(await (await machinePc.start()).both()).toEqual(agreed("active"));
    },
  );

  it.each([
    ["a trial until it is checked", trial, "reconnect"],
    ["a lifetime licence at once", licenceOf("full", null), "active"],
  ] as const)("for a second Windows user offline: %s", async (_, licence, offline) => {
    const db = database();
    const first = pc(licence, db, "first");
    const firstApp = await first.start();
    await firstApp.manager.adopt(licence);
    const second = pc(licence, db, "second");
    second.network.up = false;
    const app = await second.start();
    expect(await app.both()).toEqual(agreed(offline));
    second.network.up = true;
    await app.manager.checkIn();
    expect(await app.both()).toEqual(agreed("active"));
    expect(await firstApp.both()).toEqual(agreed("active"));
  });

  it("ends a subscription on its date", async () => {
    const { machinePc, app } = await licensed(licenceOf("full", START + 40 * DAY));
    machinePc.network.up = false;
    machinePc.later(30 * DAY);
    expect(await app.both()).toEqual(agreed("active"));
    machinePc.later(10 * DAY);
    expect(await app.both()).toEqual(agreed("expired"));
  });

  it("after a restored database lost the licence this PC holds", async () => {
    const { machinePc, app } = await licensed();
    machinePc.restoreDatabase(null);
    await app.manager.flushAfterRestore();
    expect(await app.both()).toEqual(agreed("active"));
  });

  it.each([
    ["online", true, "active"],
    ["offline", false, "reconnect"],
  ] as const)(
    "after a restored database brings a licence not read before, %s",
    async (_, up, status) => {
      const machinePc = pc();
      machinePc.network.up = up;
      const app = await machinePc.start();
      machinePc.restoreDatabase({ licence: trial, checkIn: null, mark: null, usage: null });
      const announced: LicenceStatus[] = [];
      await app.manager.flushAfterRestore((next) => announced.push(next));
      await settle();
      expect(announced).toEqual([status]);
      expect(await app.both()).toEqual(agreed(status));
    },
  );
});
