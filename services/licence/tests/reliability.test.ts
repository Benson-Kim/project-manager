import { describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { D1Store, type D1Like, type D1Statement } from "../src/d1-store";
import { MemoryStore } from "../src/memory-store";
import { LicenceService } from "../src/service";
import { httpMailer } from "../src/worker";
import type { Signer } from "../src/crypto";

async function testSigner(): Promise<Signer> {
  const pair = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  return {
    kid: "k1",
    async sign(data: Uint8Array) {
      return new Uint8Array(await webcrypto.subtle.sign("Ed25519", pair.privateKey, data));
    },
  };
}

describe("licence service reliability (REL-DESK-13)", () => {
  it("preserves an existing verification code when a resend fails to reach the mailer", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    let shouldFail = false;
    const service = new LicenceService({
      store,
      mailer: {
        async sendCode(_email, code) {
          if (shouldFail) throw new Error("smtp down");
          sent.push(code);
        },
      },
      clock: { now: () => 1_700_000_000_000 },
      signer: await testSigner(),
    });

    const machine = "a".repeat(64);
    expect((await service.startTrial("alice@example.com", machine)).ok).toBe(true);
    expect(sent).toHaveLength(1);

    // Resend fails: must return mail_unavailable AND keep the first code working
    shouldFail = true;
    expect(await service.startTrial("alice@example.com", machine)).toEqual({
      ok: false,
      error: "mail_unavailable",
    });
    const verified = await service.verifyTrial("alice@example.com", machine, sent[0]!);
    expect(verified.ok).toBe(true);
  });

  it("returns an existing redeemed perpetual licence on the machine instead of trial_used", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    const service = new LicenceService({
      store,
      mailer: {
        async sendCode(_email, code) {
          sent.push(code);
        },
      },
      clock: { now: () => 1_700_000_000_000 },
      signer: await testSigner(),
    });
    const machine = "b".repeat(64);
    const issued = await service.issueRedeemable("full");
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect((await service.redeem(issued.value.code, machine)).ok).toBe(true);

    expect((await service.startTrial("alice@example.com", machine)).ok).toBe(true);
    const result = await service.verifyTrial("alice@example.com", machine, sent[0]!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const payload = JSON.parse(Buffer.from(result.value.payload, "base64url").toString("utf8")) as {
      kind: string;
    };
    expect(payload.kind).toBe("full");
  });

  it("prefers a redeemed machine-bound paid licence over an earlier trial for the same email (AUD-REL-H2)", async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    let now = 1_700_000_000_000;
    const service = new LicenceService({
      store,
      mailer: {
        async sendCode(_email, code) {
          sent.push(code);
        },
      },
      clock: { now: () => now },
      signer: await testSigner(),
    });
    const machine = "c".repeat(64);
    expect((await service.startTrial("alice@example.com", machine)).ok).toBe(true);
    const first = await service.verifyTrial("alice@example.com", machine, sent[0]!);
    expect(first.ok).toBe(true);

    // Later the user redeems a machine-bound full key after their trial has been recorded/expired
    now += 30 * 24 * 60 * 60 * 1000;
    const issued = await service.issueRedeemable("full");
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect((await service.redeem(issued.value.code, machine)).ok).toBe(true);

    expect((await service.startTrial("alice@example.com", machine)).ok).toBe(true);
    const second = await service.verifyTrial("alice@example.com", machine, sent[1]!);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const payload = JSON.parse(Buffer.from(second.value.payload, "base64url").toString("utf8")) as {
      kind: string;
    };
    expect(payload.kind).toBe("full");
  });

  it("batches licence save and admin audit event atomically in D1Store.saveLicenceWithAudit", async () => {
    const batch = vi.fn(async () => []);
    const stmt = (): D1Statement => {
      const s: D1Statement = {
        bind: () => s,
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({}),
      };
      return s;
    };
    const db: D1Like = {
      prepare: () => stmt(),
      batch,
    };
    const store = new D1Store(db);
    await store.saveLicenceWithAudit(
      {
        licenceId: "lic-1",
        kind: "full",
        emailHash: null,
        machineHash: null,
        issuedAt: 1,
        startsAt: 1,
        expiresAt: null,
        updatesUntil: null,
        redeemCodeHash: "h",
      },
      { at: 1, action: "/v1/admin/issue", scope: "mint", client: "127.0.0.1", detail: null },
    );
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0] as unknown[])[0]).toHaveLength(2);
  });

  it("cancels response body in httpMailer on both success and failure", async () => {
    const cancelOk = vi.fn(async () => undefined);
    const cancelErr = vi.fn(async () => undefined);
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, status: 200, body: { cancel: cancelOk } })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          body: { cancel: cancelErr },
        }) as unknown as typeof fetch;

      const mailer = httpMailer({
        DB: {} as D1Like,
        SIGNING_KEY_PKCS8: "",
        SIGNING_KID: "k1",
        ADMIN_TOKEN: "",
        MAIL_API_KEY: "dummy-val",
        MAIL_FROM: "no-reply@example.com",
      });
      await mailer.sendCode("a@example.com", "123456");
      await expect(mailer.sendCode("a@example.com", "123456")).rejects.toThrow("mail 500");
      expect(cancelOk).toHaveBeenCalledTimes(1);
      expect(cancelErr).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
