import { describe, expect, it } from "vitest";
import {
  ed25519Signer,
  fromBase64Url,
  hmacSha256Base64Url,
  randomToken,
  toBase64Url,
  type Signer,
} from "../src/crypto";
import { MemoryStore } from "../src/memory-store";
import { proofKeys, type ProofKey } from "../src/proof";
import { LicenceService } from "../src/service";

const machine = "a".repeat(64);
const nonce = "n".repeat(24);

async function signer(kid: string): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return ed25519Signer(kid, new Uint8Array(pkcs8));
}

/** A licensed PC, and the proof key it was given while the service had no secret of its own. */
async function installed() {
  const store = new MemoryStore();
  const first = await signer("k1");
  const serve = (current: Signer, keys?: [ProofKey, ...ProofKey[]]) =>
    new LicenceService({
      store,
      mailer: { sendCode: async () => undefined },
      clock: { now: () => Date.UTC(2026, 11, 31) },
      signer: current,
      proofKeys: keys,
    });
  const before = serve(first);
  const issued = await before.issueRedeemable("full");
  if (!issued.ok) throw new Error(issued.error);
  const redeemed = await before.redeem(issued.value.code, machine);
  if (!redeemed.ok) throw new Error(redeemed.error);
  const { licenceId } = issued.value;
  const payload = new TextDecoder().decode(fromBase64Url(redeemed.value.payload));
  const pop = String((JSON.parse(payload) as { pop: unknown }).pop);
  const checkIn = async (service: LicenceService, key: string) => {
    const canonical = `checkin:${licenceId}:${machine}:${nonce}:0`;
    const proof = await hmacSha256Base64Url(key, canonical);
    return (await service.checkIn(licenceId, machine, nonce, 0, proof)).ok;
  };
  return { first, serve, pop, licenceId, checkIn };
}

describe("proof keys", () => {
  it("are unchanged while the service has no secret of its own", async () => {
    const pc = await installed();
    const raw = new TextEncoder().encode(`modulus-pop:${pc.licenceId}:${machine}`);
    expect(pc.pop).toBe(toBase64Url(await pc.first.sign(raw)));
  });

  it("outlive a change of signing key once they come from a secret", async () => {
    const pc = await installed();
    const secret = randomToken(32);
    const own = await hmacSha256Base64Url(secret, `modulus-pop:${pc.licenceId}:${machine}`);
    const second = await signer("k2");
    const rotated = pc.serve(second, proofKeys(second, secret));
    expect(await pc.checkIn(rotated, own)).toBe(true);
    expect(await pc.checkIn(rotated, pc.pop)).toBe(false);
    const listed = pc.serve(second, proofKeys(second, secret, [pc.first]));
    expect(await pc.checkIn(listed, pc.pop)).toBe(true);
  });

  it("refuse a key made for another licence, or from another secret", async () => {
    const pc = await installed();
    const secret = randomToken(32);
    const service = pc.serve(pc.first, proofKeys(pc.first, secret));
    const elsewhere = `modulus-pop:${"x".repeat(22)}:${machine}`;
    for (const key of [
      await hmacSha256Base64Url(secret, elsewhere),
      await hmacSha256Base64Url(randomToken(32), `modulus-pop:${pc.licenceId}:${machine}`),
    ]) {
      expect(await pc.checkIn(service, key)).toBe(false);
    }
    expect((await service.checkIn(pc.licenceId, machine, nonce, 0, "")).ok).toBe(false);
  });
});
