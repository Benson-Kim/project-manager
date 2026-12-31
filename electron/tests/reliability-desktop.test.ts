import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { retargetDatabase } from "../db-apply";
import { LicenceManager, type LicenceMirror, type MirroredState } from "../licence/manager";
import { resolveDefaultUserKey } from "../licence/sql-mirror";
import { sealMark, sealUsage, usageLimit } from "../licence/policy";
import type { LicenceState, StateStore } from "../licence/state-file";

const DAY = 24 * 60 * 60 * 1000;
const MACHINE = "a".repeat(64);
const START = Date.UTC(2026, 6, 1);
const LIC_ID = "L".repeat(22);

function makeSigner() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubDer = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const signDoc = (body: Record<string, unknown>) => {
    const claims = {
      typ: "nonce" in body ? "checkin" : "licence",
      aud: "modulus-desktop",
      iss: "modulus-licence-service",
    };
    const encoded = Buffer.from(JSON.stringify({ v: 1, ...claims, ...body })).toString("base64url");
    return {
      kid: "k1",
      payload: encoded,
      sig: sign(null, Buffer.from(encoded, "ascii"), privateKey).toString("base64url"),
    };
  };
  return { keys: { k1: pubDer }, signDoc };
}

describe("Desktop licence reliability (REL-DESK-01)", () => {
  it("never burns the trial allowance on D1 when local stateMac is mismatched and heals on check-in", async () => {
    const { keys, signDoc } = makeSigner();
    const markKeyBuf = randomBytes(32);
    const markKey = markKeyBuf.toString("base64url");
    const licenceDoc = signDoc({
      licenceId: LIC_ID,
      kind: "trial",
      machineHash: MACHINE,
      startsAt: START,
      expiresAt: START + 14 * DAY,
      updatesUntil: null,
      usageLimitMs: 112 * 3600_000,
    });
    const prevCheckIn = signDoc({
      licenceId: LIC_ID,
      machineHash: MACHINE,
      nonce: "prev-nonce",
      serverTime: START + DAY,
      usedMs: 30 * 60_000, // 30 min
      licence: licenceDoc,
    });

    let fileState: LicenceState = {
      markKey,
      licence: licenceDoc,
      checkIn: prevCheckIn,
      mark: sealMark(START + DAY, markKeyBuf),
      usage: sealUsage(LIC_ID, 30 * 60_000, markKeyBuf),
      stateMac: "corrupted-mac",
    };

    const store: StateStore = {
      read: () => fileState,
      write: (next) => {
        fileState = next;
      },
    };
    const writeCalls: Array<{ state: MirroredState; opts?: { forceUserReplace?: boolean } }> = [];
    const mirror: LicenceMirror = {
      read: async () => null,
      write: async (state, opts) => {
        writeCalls.push({ state, opts });
      },
    };

    let postedUsedMs: number | null = null;
    const service = {
      post: async (_path: string, body: Record<string, unknown>) => {
        postedUsedMs = body.usedMs as number;
        return signDoc({
          licenceId: LIC_ID,
          machineHash: MACHINE,
          nonce: body.nonce,
          serverTime: START + 2 * DAY,
          usedMs: 30 * 60_000,
          licence: licenceDoc,
        });
      },
    };

    const manager = new LicenceManager({
      enforce: true,
      keys,
      machineHash: MACHINE,
      store,
      mirror,
      service,
      wall: () => START + 2 * DAY,
    });

    // Local stateMac is corrupted => local usedMs is Infinity
    expect(manager.usedMs()).toBe(Infinity);
    const status = await manager.checkIn();

    // Must NOT report clamped Infinity (112h = 403,200,000 ms) to D1!
    expect(postedUsedMs).toBe(30 * 60_000);
    expect(postedUsedMs).toBeLessThan(
      usageLimit({
        licenceId: LIC_ID,
        kind: "trial",
        machineHash: MACHINE,
        startsAt: START,
        expiresAt: START + 14 * DAY,
        updatesUntil: null,
        usageLimitMs: 112 * 3600_000,
      }),
    );
    expect(status).toBe("active");
    // Heals SQL mirror with forceUserReplace: true
    expect(writeCalls.at(-1)?.opts?.forceUserReplace).toBe(true);
  });

  it("flushes clean per-user UserState when adopting a shared-PC machine licence", async () => {
    const { keys, signDoc } = makeSigner();
    const userBKey = randomBytes(32).toString("base64url");
    const licenceDoc = signDoc({
      licenceId: LIC_ID,
      kind: "full",
      machineHash: MACHINE,
      startsAt: START,
      expiresAt: null,
      updatesUntil: null,
    });
    let fileState: LicenceState = {
      markKey: userBKey,
      licence: null,
      checkIn: null,
      mark: null,
      usage: null,
      stateMac: null,
    };
    const writeMirror = vi.fn(async () => undefined);
    const manager = new LicenceManager({
      enforce: true,
      keys,
      machineHash: MACHINE,
      store: {
        read: () => fileState,
        write: (s) => {
          fileState = s;
        },
      },
      mirror: {
        // Shared-PC machine licence present, but User B has no UserState yet (mark/usage/stateMac null)
        read: async () => ({
          licence: licenceDoc,
          checkIn: null,
          mark: null,
          usage: null,
          stateMac: null,
        }),
        write: writeMirror,
      },
      service: null,
      wall: () => START + DAY,
    });

    const status = await manager.start();
    expect(status).toBe("active");
    expect(writeMirror).toHaveBeenCalledTimes(1);
    expect(fileState.mark).not.toBeNull();
    expect(fileState.stateMac).not.toBeNull();
  });

  it("passes forceUserReplace when flushing licence mirror after backup restore", async () => {
    const { keys, signDoc } = makeSigner();
    const licence = signDoc({
      licenceId: LIC_ID,
      kind: "full",
      machineHash: MACHINE,
      startsAt: START,
      expiresAt: null,
      updatesUntil: null,
    });
    const markKey = randomBytes(32).toString("base64url");
    const writeMirror = vi.fn(async () => undefined);
    const manager = new LicenceManager({
      enforce: true,
      keys,
      machineHash: MACHINE,
      store: {
        read: () => ({
          markKey,
          licence,
          checkIn: null,
          mark: null,
          usage: null,
          stateMac: null,
        }),
        write: () => undefined,
      },
      mirror: { read: async () => null, write: writeMirror },
      service: null,
    });
    await manager.flushAfterRestore();
    expect(writeMirror).toHaveBeenCalledWith(expect.anything(), { forceUserReplace: true });
  });
});

describe("Desktop scripts and db-apply hardening (REL-DESK-11/12)", () => {
  it("retargets USE ProjectManager even with trailing inline SQL comments", () => {
    const out = retargetDatabase("USE ProjectManager; -- header comment\nGO", "TestDb");
    expect(out).toBe("USE [TestDb]; -- header comment\nGO");
  });

  it("derives deterministic per-user mirror keys from Entra ID SIDs on win32 (AUD-REL-L3)", async () => {
    if (process.platform !== "win32") return;
    const key1 = await resolveDefaultUserKey(async () => "S-1-12-1-100-200-300-400");
    const key2 = await resolveDefaultUserKey(async () => "S-1-12-1-100-200-300-400");
    const keyOther = await resolveDefaultUserKey(async () => "S-1-12-1-100-200-300-401");
    expect(key1).toBe(key2);
    expect(key1).not.toBe(keyOther);
  });
});
