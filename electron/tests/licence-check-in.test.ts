import { generateKeyPairSync, randomBytes } from "crypto";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { ed25519Signer } from "../../services/licence/src/crypto";
import { MemoryStore } from "../../services/licence/src/memory-store";
import { proofKeys } from "../../services/licence/src/proof";
import { LicenceService } from "../../services/licence/src/service";
import { machineHashFor } from "../licence/machine-id";
import { LicenceManager } from "../licence/manager";
import { LicenceServiceError } from "../licence/service-client";
import { SealedStateFile, type Sealer } from "../licence/state-file";

const machine = "a".repeat(64);

const sealer: Sealer = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (sealed) => sealed.toString(),
};

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

async function keyPair(kid: string) {
  const pair = generateKeyPairSync("ed25519");
  const pkcs8 = pair.privateKey.export({ type: "pkcs8", format: "der" });
  return {
    signer: await ed25519Signer(kid, new Uint8Array(pkcs8)),
    spki: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
  };
}

/** An installed app, and a service behind it that can be replaced by a later deployment. */
async function install() {
  const [k1, k2] = [await keyPair("k1"), await keyPair("k2")];
  const store = new MemoryStore();
  const clock = { now: () => Date.UTC(2026, 11, 31) };
  const mailer = { sendCode: async () => undefined };
  const deploy = (signer = k1.signer, secret?: string, retired = [] as (typeof signer)[]) =>
    new LicenceService({
      store,
      mailer,
      clock,
      signer,
      proofKeys: proofKeys(signer, secret, retired),
    });
  let service = deploy();
  const dir = mkdtempSync(join(tmpdir(), "licence-check-in-"));
  dirs.push(dir);
  const file = new SealedStateFile(join(dir, "licence.bin"), sealer);
  const manager = new LicenceManager({
    enforce: true,
    keys: { k1: k1.spki, k2: k2.spki },
    machineHash: machine,
    store: file,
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
        if (!outcome.ok) throw new LicenceServiceError(outcome.error);
        return outcome.value;
      },
    },
    wall: clock.now,
    monotonic: clock.now,
  });
  await manager.start();
  const issued = await service.issueRedeemable("full");
  if (!issued.ok) throw new Error(issued.error);
  await manager.redeem(issued.value.code);
  const checkIn = async () => {
    const failures: string[] = [];
    await manager.checkIn((reason) => failures.push(reason));
    return failures;
  };
  return {
    k1,
    k2,
    file,
    checkIn,
    upgrade: (...args: Parameters<typeof deploy>) => void (service = deploy(...args)),
  };
}

describe("an installed app while the licence service changes", () => {
  it("keeps checking in through the new secret and then a new signing key", async () => {
    const app = await install();
    const secret = randomBytes(32).toString("base64url");
    app.upgrade(app.k1.signer, secret);
    expect(await app.checkIn()).toEqual([]);
    app.upgrade(app.k2.signer, secret);
    expect(await app.checkIn()).toEqual([]);
    expect(await app.checkIn()).toEqual([]);
  });

  it("is accepted through a retired key when it never saw the new secret", async () => {
    const app = await install();
    const secret = randomBytes(32).toString("base64url");
    app.upgrade(app.k2.signer, secret, [app.k1.signer]);
    expect(await app.checkIn()).toEqual([]);
    app.upgrade(app.k2.signer, secret);
    expect(await app.checkIn()).toEqual([]);
  });

  it.each([
    ["removed", undefined],
    ["changed", randomBytes(32).toString("base64url")],
  ])("is refused once a PROOF_KEY it has used is %s", async (_, later) => {
    const app = await install();
    app.upgrade(app.k1.signer, randomBytes(32).toString("base64url"));
    expect(await app.checkIn()).toEqual([]);
    app.upgrade(app.k1.signer, later);
    expect(await app.checkIn()).toEqual(["unknown_licence"]);
  });

  it("still has this PC's id beside its licence after later saves", async () => {
    const app = await install();
    expect(await app.checkIn()).toEqual([]);
    expect(await machineHashFor(app.file, async () => null)).toBe(machine);
  });

  it("is told when the service no longer recognises it", async () => {
    const app = await install();
    app.upgrade(app.k2.signer, randomBytes(32).toString("base64url"));
    expect(await app.checkIn()).toEqual(["unknown_licence"]);
  });
});
