import { generateKeyPairSync, randomBytes } from "crypto";
import { describe, expect, it } from "vitest";
import { ed25519Signer } from "../../services/licence/src/crypto";
import { MemoryStore } from "../../services/licence/src/memory-store";
import { LicenceService } from "../../services/licence/src/service";
import { badgeText } from "../licence/licence-text";
import { LicenceManager } from "../licence/manager";
import type { LicenceState } from "../licence/state-file";
import { licenceView } from "../licence/view";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const machine = "a".repeat(64);

async function licensedPc() {
  const clock = { at: Date.UTC(2026, 11, 31) };
  const pair = generateKeyPairSync("ed25519");
  const pkcs8 = pair.privateKey.export({ type: "pkcs8", format: "der" });
  const spki = pair.publicKey.export({ type: "spki", format: "der" });
  const service = new LicenceService({
    store: new MemoryStore(),
    mailer: { sendCode: async () => undefined },
    clock: { now: () => clock.at },
    signer: await ed25519Signer("k1", new Uint8Array(pkcs8)),
  });
  let state: LicenceState = {
    licence: null,
    checkIn: null,
    mark: null,
    usage: null,
    markKey: randomBytes(32).toString("base64url"),
  };
  const manager = new LicenceManager({
    enforce: true,
    keys: { k1: spki.toString("base64url") },
    machineHash: machine,
    store: { read: () => state, write: (next) => void (state = next) },
    mirror: null,
    service: {
      post: async (path, b) => {
        const outcome =
          path === "/v1/checkin"
            ? await service.checkIn(
                String(b.licenceId),
                String(b.machineHash),
                String(b.nonce),
                Number(b.usedMs),
                String(b.proof),
              )
            : await service.redeem(String(b.code), String(b.machineHash));
        if (!outcome.ok) throw new Error(outcome.error);
        return outcome.value;
      },
    },
    wall: () => clock.at,
    monotonic: () => clock.at,
  });
  await manager.start();
  const issued = await service.issueRedeemable("full");
  if (!issued.ok) throw new Error(issued.error);
  await manager.redeem(issued.value.code);
  const badge = () => badgeText(licenceView(manager));
  return { clock, service, manager, badge, licenceId: issued.value.licenceId };
}

describe("a licensed PC changed to a trial by the licence service", () => {
  it("counts down from the next check-in, ends after its hours, and can be given back", async () => {
    const pc = await licensedPc();
    expect([pc.manager.licence()?.kind, pc.badge()]).toEqual(["full", null]);

    await pc.service.convert(pc.licenceId, "trial");
    expect(await pc.manager.checkIn()).toBe("active");
    expect(pc.badge()).toBe("Trial: 14 days or 112 hours left");

    pc.manager.recordUse(105 * HOUR);
    expect(pc.badge()).toBe("Trial: 7 hours of use left");
    pc.manager.recordUse(7 * HOUR);
    expect(pc.manager.status()).toBe("expired");

    await pc.service.convert(pc.licenceId, "full");
    expect(await pc.manager.checkIn()).toBe("active");
    expect(pc.badge()).toBeNull();
  });

  it("gives the full hours again each time the trial is started again", async () => {
    const pc = await licensedPc();
    await pc.service.convert(pc.licenceId, "trial");
    await pc.manager.checkIn();
    for (const used of [70, 100, 112]) {
      pc.manager.recordUse(used * HOUR);
      await pc.service.convert(pc.licenceId, "full");
      await pc.service.convert(pc.licenceId, "trial");
      expect(await pc.manager.checkIn()).toBe("active");
      const left = pc.manager.allowance();
      expect((left?.limitMs ?? 0) - (left?.usedMs ?? 0)).toBe(112 * HOUR);
      expect(await pc.manager.checkIn()).toBe("active");
    }
    pc.manager.recordUse(HOUR);
    await pc.manager.checkIn();
    const left = pc.manager.allowance();
    expect((left?.limitMs ?? 0) - (left?.usedMs ?? 0)).toBe(111 * HOUR);
  });

  it("ends after 14 days even with hours to spare", async () => {
    const pc = await licensedPc();
    await pc.service.convert(pc.licenceId, "trial");
    await pc.manager.checkIn();
    pc.clock.at += 14 * DAY;
    expect(await pc.manager.checkIn()).toBe("expired");
    expect(pc.badge()).toBe("Trial ended");
  });
});
