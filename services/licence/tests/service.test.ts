import { describe, expect, it, vi } from "vitest";
import { adminHtml, adminStyle } from "../src/admin-page";
import { adminScript } from "../src/admin-script";
import {
  DOCUMENT_AUDIENCE,
  DOCUMENT_ISSUER,
  ed25519Signer,
  fromBase64Url,
  hmacSha256Base64Url,
  type SignedDocument,
} from "../src/crypto";
import { createHandler } from "../src/handler";
import { D1Store, type D1Like } from "../src/d1-store";
import { MemoryStore } from "../src/memory-store";
import type { LicenceRecord, Mailer } from "../src/ports";
import {
  CODE_ATTEMPTS,
  CODE_LIFETIME,
  FREE_UPDATES,
  hashEmail,
  LicenceService,
  TRIAL_LENGTH,
  MAX_REPORTED_USE,
  TRIAL_USAGE_LIMIT,
  type TrialTerms,
} from "../src/service";
import { trialTerms } from "../src/worker";

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 17);
const machineA = "a".repeat(64);
const machineB = "b".repeat(64);
const email = "tester@example.com";

type Payload = Record<string, unknown>;

async function setup(
  options: {
    mailer?: Mailer;
    mailTimeoutMs?: number;
    readToken?: string;
    strictClientIp?: boolean;
    healthCacheMs?: number;
    trial?: TrialTerms;
  } = {},
) {
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const signer = await ed25519Signer("test", pkcs8);
  const adminToken = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const sent: { email: string; code: string }[] = [];
  const clock = { at: START, now: () => clock.at };
  const store = new MemoryStore();
  const service = new LicenceService({
    store,
    mailer: options.mailer ?? {
      sendCode: async (to, code) => void sent.push({ email: to, code }),
    },
    clock,
    signer,
    mailTimeoutMs: options.mailTimeoutMs,
    trial: options.trial,
  });
  const logged: Record<string, unknown>[] = [];
  const handle = createHandler({
    service,
    adminToken,
    readToken: options.readToken,
    strictClientIp: options.strictClientIp,
    healthCacheMs: options.healthCacheMs,
    now: () => clock.at,
    log: (event) => void logged.push(event),
    adminPage: { html: adminHtml, style: adminStyle, script: `(${adminScript.toString()})();` },
  });

  async function call(path: string, body: unknown, headers: Record<string, string> = {}) {
    const response = await handle(
      new Request(`https://licence.test${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const admin = (path: string, body: unknown) =>
    call(path, body, { authorization: `Bearer ${adminToken}` });

  async function open(document: unknown): Promise<Payload> {
    const doc = document as SignedDocument;
    const valid = await crypto.subtle.verify(
      "Ed25519",
      keys.publicKey,
      new Uint8Array(fromBase64Url(doc.sig)),
      new TextEncoder().encode(doc.payload),
    );
    expect(valid).toBe(true);
    return JSON.parse(new TextDecoder().decode(fromBase64Url(doc.payload))) as Payload;
  }

  async function trial(address = email, machineHash = machineA) {
    expect((await call("/v1/trial/start", { email: address, machineHash })).status).toBe(202);
    const code = sent.at(-1)?.code ?? "";
    return call("/v1/trial/verify", { email: address, machineHash, code });
  }

  async function proofFor(doc: unknown, canonical: string): Promise<string> {
    const payload = await open(doc);
    return hmacSha256Base64Url(String(payload.pop ?? ""), canonical);
  }

  async function checkInCall(
    doc: unknown,
    body: { licenceId: string; machineHash: string; nonce: string; usedMs?: number },
    headers: Record<string, string> = {},
  ) {
    const proof = await proofFor(
      doc,
      `checkin:${body.licenceId}:${body.machineHash}:${body.nonce}:${body.usedMs ?? 0}`,
    );
    return call("/v1/checkin", { ...body, proof }, headers);
  }

  return {
    clock,
    sent,
    store,
    logged,
    service,
    handle,
    call,
    admin,
    open,
    trial,
    proofFor,
    checkInCall,
  };
}

describe("licence service", () => {
  it("issues a signed 14-day trial dated by the server clock", async () => {
    const t = await setup();
    const result = await t.trial();
    expect(result.status).toBe(200);
    const licence = await t.open(result.body);
    expect(licence).toMatchObject({ kind: "trial", machineHash: machineA, startsAt: START });
    expect(licence.expiresAt).toBe(START + TRIAL_LENGTH);
  });

  it("keeps the original start date when the app is reinstalled", async () => {
    const t = await setup();
    const first = await t.open((await t.trial()).body);
    t.clock.at += 5 * DAY;
    const again = await t.open((await t.trial()).body);
    expect(again.licenceId).toBe(first.licenceId);
    expect(again.startsAt).toBe(START);
    expect(again.expiresAt).toBe(START + TRIAL_LENGTH);
  });

  it("refuses a second trial for the same machine or the same email", async () => {
    const t = await setup();
    await t.trial();
    expect((await t.trial("other@example.com", machineA)).body).toEqual({ error: "trial_used" });
    expect((await t.trial(email, machineB)).status).toBe(409);
  });

  it("signs every document with a type, audience and issuer claim", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const licence = await t.open(trialRes.body);
    expect(licence).toMatchObject({
      typ: "licence",
      aud: DOCUMENT_AUDIENCE,
      iss: DOCUMENT_ISSUER,
    });
    const nonce = "n".repeat(24);
    const checkIn = await t.open(
      (
        await t.checkInCall(trialRes.body, {
          licenceId: String(licence.licenceId),
          machineHash: machineA,
          nonce,
        })
      ).body,
    );
    expect(checkIn).toMatchObject({ typ: "checkin", aud: DOCUMENT_AUDIENCE, iss: DOCUMENT_ISSUER });
    expect(await t.open(checkIn.licence)).toMatchObject({ typ: "licence" });
  });

  it("keeps the highest hours used and signs the trial hours limit", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const licence = await t.open(trialRes.body);
    expect(licence.usageLimitMs).toBe(112 * 60 * 60 * 1000);
    const report = async (usedMs?: number) =>
      t.open(
        (
          await t.checkInCall(trialRes.body, {
            licenceId: String(licence.licenceId),
            machineHash: machineA,
            nonce: "n".repeat(24),
            ...(usedMs === undefined ? {} : { usedMs }),
          })
        ).body,
      );
    expect((await report(5_000)).usedMs).toBe(5_000);
    expect((await report(1_000)).usedMs).toBe(5_000);
    expect((await report()).usedMs).toBe(5_000);
    const bad = await t.call("/v1/checkin", {
      licenceId: licence.licenceId,
      machineHash: machineA,
      nonce: "n".repeat(24),
      usedMs: -1,
      proof: "p".repeat(43),
    });
    expect(bad.status).toBe(400);
  });

  it("carries no machine or email hash in the trial_used refusal or in what it logs", async () => {
    const t = await setup();
    await t.trial();
    const refused = await t.trial("other@example.com", machineA);
    expect(refused).toEqual({ status: 409, body: { error: "trial_used" } });
    const everything = JSON.stringify([refused, t.logged, t.store.adminEvents]);
    expect(everything).not.toContain(machineA);
    expect(everything).not.toContain(await hashEmail(email));
    expect(everything).not.toContain(await hashEmail("other@example.com"));
  });

  it("moves a PC holding a full licence to free at its next check-in after the admin converts it", async () => {
    const t = await setup();
    const issued = (await t.admin("/v1/admin/issue", { kind: "full" })).body as {
      licenceId: string;
      code: string;
    };
    const redeemedRes = await t.call("/v1/licence/redeem", {
      code: issued.code,
      machineHash: machineA,
    });
    const redeemed = await t.open(redeemedRes.body);
    expect(redeemed).toMatchObject({ kind: "full", expiresAt: null, updatesUntil: null });
    expect(
      (await t.admin("/v1/admin/convert", { licenceId: issued.licenceId, kind: "free" })).status,
    ).toBe(200);
    const nonce = "n".repeat(24);
    const reply = await t.open(
      (
        await t.checkInCall(redeemedRes.body, {
          licenceId: issued.licenceId,
          machineHash: machineA,
          nonce,
        })
      ).body,
    );
    expect(await t.open(reply.licence)).toMatchObject({
      kind: "free",
      machineHash: machineA,
      updatesUntil: START + FREE_UPDATES,
    });
  });

  it("rejects extra fields such as a requested licence kind", async () => {
    const t = await setup();
    await t.call("/v1/trial/start", { email, machineHash: machineA });
    const code = t.sent.at(-1)?.code;
    const result = await t.call("/v1/trial/verify", {
      email,
      machineHash: machineA,
      code,
      kind: "full",
      expiresAt: null,
    });
    expect(result).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect((await t.admin("/v1/admin/testers", {})).body.testers).toEqual([]);
  });

  it("burns the code after too many wrong guesses and after it expires", async () => {
    const t = await setup();
    await t.call("/v1/trial/start", { email, machineHash: machineA });
    const code = t.sent.at(-1)?.code ?? "";
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < CODE_ATTEMPTS; i++) {
      await t.call("/v1/trial/verify", { email, machineHash: machineA, code: wrong });
    }
    expect((await t.call("/v1/trial/verify", { email, machineHash: machineA, code })).body).toEqual(
      {
        error: "invalid_code",
      },
    );

    await t.call("/v1/trial/start", { email, machineHash: machineA });
    t.clock.at += CODE_LIFETIME + 1;
    const late = await t.call("/v1/trial/verify", {
      email,
      machineHash: machineA,
      code: t.sent.at(-1)?.code,
    });
    expect(late.status).toBe(400);
  });

  it("rate limits code checks and trial starts", async () => {
    const t = await setup();
    const verify = () =>
      t.call("/v1/trial/verify", { email, machineHash: machineA, code: "123456" });
    for (let i = 0; i < 10; i++) expect((await verify()).status).toBe(400);
    expect((await verify()).status).toBe(429);

    for (let i = 0; i < 5; i++)
      await t.call("/v1/trial/start", { email: "x@example.com", machineHash: machineB });
    expect(
      (await t.call("/v1/trial/start", { email: "x@example.com", machineHash: machineB })).status,
    ).toBe(429);
    t.clock.at += 61 * 60_000;
    expect(
      (await t.call("/v1/trial/start", { email: "x@example.com", machineHash: machineB })).status,
    ).toBe(202);
  });

  it("answers a check-in with the converted licence and the server time", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const { licenceId } = (await t.open(trialRes.body)) as { licenceId: string };
    t.clock.at += 20 * DAY;
    expect((await t.admin("/v1/admin/convert", { licenceId, kind: "free" })).status).toBe(200);
    const nonce = "n".repeat(24);
    const reply = await t.open(
      (await t.checkInCall(trialRes.body, { licenceId, machineHash: machineA, nonce })).body,
    );
    expect(reply).toMatchObject({
      licenceId,
      machineHash: machineA,
      nonce,
      serverTime: t.clock.at,
    });
    const licence = await t.open(reply.licence);
    expect(licence).toMatchObject({ kind: "free", expiresAt: null, startsAt: START });
    expect(licence.updatesUntil).toBe(t.clock.at + FREE_UPDATES);
  });

  it("refuses check-ins, feedback and consent from another machine", async () => {
    const t = await setup();
    const { licenceId } = await t.open((await t.trial()).body);
    const other = { licenceId, machineHash: machineB, proof: "p".repeat(43) };
    expect((await t.call("/v1/checkin", { ...other, nonce: "n".repeat(24) })).status).toBe(404);
    expect(
      (await t.call("/v1/feedback", { ...other, body: "hi", appVersion: "1.0.0" })).status,
    ).toBe(404);
    expect(
      (
        await t.call("/v1/consent", {
          ...other,
          kind: "name",
          granted: true,
          quote: "",
          displayName: "A",
        })
      ).status,
    ).toBe(404);
  });

  it("keeps the latest consent so a tester can withdraw it", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const { licenceId } = (await t.open(trialRes.body)) as { licenceId: string };
    const consent = {
      licenceId,
      machineHash: machineA,
      kind: "testimonial",
      quote: "Saves us hours",
    };
    const proofTrue = await t.proofFor(
      trialRes.body,
      `consent:${licenceId}:${machineA}:testimonial:true:Saves us hours:`,
    );
    expect(
      (await t.call("/v1/consent", { ...consent, granted: true, proof: proofTrue })).status,
    ).toBe(200);
    t.clock.at += 1000;
    const proofFalse = await t.proofFor(
      trialRes.body,
      `consent:${licenceId}:${machineA}:testimonial:false:Saves us hours:`,
    );
    expect(
      (await t.call("/v1/consent", { ...consent, granted: false, proof: proofFalse })).status,
    ).toBe(200);
    const feedbackProof = await t.proofFor(
      trialRes.body,
      `feedback:${licenceId}:${machineA}:1.0.0:Nice`,
    );
    expect(
      (
        await t.call("/v1/feedback", {
          licenceId,
          machineHash: machineA,
          body: "Nice",
          appVersion: "1.0.0",
          proof: feedbackProof,
        })
      ).status,
    ).toBe(200);
    const [row] = (await t.admin("/v1/admin/testers", {})).body.testers as {
      email: string;
      feedbackCount: number;
      consents: { kind: string; granted: boolean }[];
    }[];
    expect(row).toMatchObject({ email, feedbackCount: 1 });
    expect(row?.consents).toEqual([
      expect.objectContaining({ kind: "testimonial", granted: false }),
    ]);
  });

  it("starts a trial on a PC that holds a one-off licence, and only there", async () => {
    const t = await setup();
    const toTrial = async (licenceId: string) =>
      (await t.admin("/v1/admin/convert", { licenceId, kind: "trial", confirm: licenceId })).status;
    const { licenceId, code } = (await t.admin("/v1/admin/issue", { kind: "full" })).body as {
      licenceId: string;
      code: string;
    };
    expect(await toTrial(licenceId)).toBe(409);
    await t.call("/v1/licence/redeem", { code, machineHash: machineA });
    t.clock.at += 3 * DAY;
    expect(await toTrial(licenceId)).toBe(200);
    const again = await t.call("/v1/licence/redeem", { code, machineHash: machineA });
    expect(await t.open(again.body)).toMatchObject({
      kind: "trial",
      startsAt: START + 3 * DAY,
      expiresAt: START + 17 * DAY,
      usageLimitMs: TRIAL_USAGE_LIMIT,
    });
    t.clock.at += DAY;
    expect(await toTrial(licenceId)).toBe(409);
    expect((await t.admin("/v1/admin/convert", { licenceId, kind: "full" })).status).toBe(200);
  });

  it("starts no trial unless the request names the licence a second time", async () => {
    const t = await setup();
    const { licenceId, code } = (await t.admin("/v1/admin/issue", { kind: "full" })).body as {
      licenceId: string;
      code: string;
    };
    await t.call("/v1/licence/redeem", { code, machineHash: machineA });
    for (const confirm of [undefined, "", licenceId.slice(0, 8), "x".repeat(22)]) {
      const reply = await t.admin("/v1/admin/convert", { licenceId, kind: "trial", confirm });
      expect(reply).toEqual({ status: 400, body: { error: "not_confirmed" } });
    }
    expect((await t.store.getLicence(licenceId))?.kind).toBe("full");
    const refusal = { licenceId, kind: "trial", refused: 400 };
    expect(t.store.adminEvents.at(-1)?.detail).toBe(JSON.stringify(refusal));
  });

  it("binds a redeem code to the first machine that uses it", async () => {
    const t = await setup();
    const { code } = (await t.admin("/v1/admin/issue", { kind: "full" })).body as { code: string };
    const licence = await t.open(
      (await t.call("/v1/licence/redeem", { code, machineHash: machineA })).body,
    );
    expect(licence).toMatchObject({
      kind: "full",
      machineHash: machineA,
      expiresAt: null,
      updatesUntil: null,
    });
    expect((await t.call("/v1/licence/redeem", { code, machineHash: machineB })).status).toBe(400);
    expect((await t.call("/v1/licence/redeem", { code, machineHash: machineA })).status).toBe(200);
  });

  it("shows the admin when a code was activated, refused and confirmed by the PC", async () => {
    const t = await setup();
    const { licenceId, code } = (await t.admin("/v1/admin/issue", { kind: "full" })).body as {
      licenceId: string;
      code: string;
    };
    const history = async () =>
      ((await t.admin("/v1/admin/history", { licenceId })).body.events as { action: string }[]).map(
        (e) => e.action,
      );
    const document = (await t.call("/v1/licence/redeem", { code, machineHash: machineA })).body;
    const checkIn = { licenceId, machineHash: machineA, nonce: "n".repeat(24) };
    const forged = await t.call("/v1/checkin", { ...checkIn, usedMs: 0, proof: "A".repeat(43) });
    expect(forged.status).not.toBe(200);
    expect(await history()).toEqual(["activated"]);

    t.clock.at += 1000;
    expect((await t.checkInCall(document, { ...checkIn, usedMs: 0 })).status).toBe(200);
    await t.call("/v1/licence/redeem", { code, machineHash: machineB });
    expect(await history()).toEqual(["refused", "confirmed", "activated"]);
    const { testers } = (await t.admin("/v1/admin/testers", {})).body as {
      testers: { activation: unknown }[];
    };
    expect(testers[0]!.activation).toEqual({
      activatedAt: START,
      confirmedAt: START + 1000,
      refusals: 1,
    });
    expect((await t.call("/v1/admin/history", { licenceId })).status).toBe(401);
  });

  it("binds a redeem code to one machine when two redeem it at the same moment", async () => {
    const t = await setup();
    const { code } = (await t.admin("/v1/admin/issue", { kind: "full" })).body as { code: string };
    const replies = await Promise.all(
      [machineA, machineB].map((machineHash) =>
        t.call("/v1/licence/redeem", { code, machineHash }),
      ),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400]);
    const winner = await t.open(replies.find((r) => r.status === 200)?.body);
    const loser = winner.machineHash === machineA ? machineB : machineA;
    expect((await t.call("/v1/licence/redeem", { code, machineHash: loser })).status).toBe(400);
    expect(
      (await t.call("/v1/licence/redeem", { code, machineHash: winner.machineHash })).status,
    ).toBe(200);
  });
});

describe("licence service HTTP surface", () => {
  const health = (t: Awaited<ReturnType<typeof setup>>, method = "GET") =>
    t.handle(new Request("https://licence.test/health", { method }));

  it("answers GET /health with ok and no caching", async () => {
    const t = await setup();
    const response = await health(t);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("refuses other methods on /health", async () => {
    const t = await setup();
    expect((await health(t, "POST")).status).toBe(405);
  });

  it("reports 503 without the database error text when the store fails", async () => {
    const t = await setup();
    t.store.ping = async () => {
      throw new Error("D1_ERROR: no such table: licence");
    };
    const response = await health(t);
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ status: "unavailable" });
    expect(t.logged).toContainEqual({ event: "health_failed", error: "Error" });
    expect(text + JSON.stringify(t.logged)).not.toContain("no such table");
  });

  it("requires the admin token on every admin route", async () => {
    const t = await setup();
    for (const path of [
      "/v1/admin/testers",
      "/v1/admin/feedback",
      "/v1/admin/convert",
      "/v1/admin/issue",
    ]) {
      expect((await t.call(path, {})).status).toBe(401);
      expect(
        (await t.call(path, {}, { authorization: "Bearer wrong-token-of-enough-length-000000" }))
          .status,
      ).toBe(401);
    }
  });

  it("refuses every admin call when the configured token is too short", async () => {
    const t = await setup();
    const handle = createHandler({
      service: t.service,
      adminToken: "short",
      adminPage: { html: "", style: "", script: "" },
    });
    const response = await handle(
      new Request("https://licence.test/v1/admin/testers", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer short" },
        body: "{}",
      }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects malformed requests without echoing them", async () => {
    const t = await setup();
    expect(
      (await t.call("/v1/trial/start", { email: "not-an-email", machineHash: machineA })).body,
    ).toEqual({
      error: "invalid_request",
    });
    expect((await t.call("/v1/trial/start", [email])).status).toBe(400);
    expect(
      (
        await t.call("/v1/checkin", {
          licenceId: "../../etc",
          machineHash: machineA,
          nonce: "x".repeat(20),
          proof: "p".repeat(43),
        })
      ).status,
    ).toBe(400);
    expect((await t.call("/v1/nope", {})).status).toBe(404);
    const plain = await t.handle(
      new Request("https://licence.test/v1/trial/start", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
    );
    expect(plain.status).toBe(400);
    const get = await t.handle(new Request("https://licence.test/v1/checkin"));
    expect(get.status).toBe(405);
  });

  it("serves the admin page under a strict policy with no inline or HTML-injecting script", async () => {
    const t = await setup();
    const page = await t.handle(new Request("https://licence.test/admin"));
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    const html = await page.text();
    expect(html).not.toMatch(/<script>|<style|\sstyle=|\son[a-z]+=/i);
    const style = await t.handle(new Request("https://licence.test/admin.css"));
    expect(style.headers.get("content-type")).toContain("text/css");
    expect(await style.text()).not.toMatch(/url\((?!"\/admin-assets\/)|@import/);
    const script = await (await t.handle(new Request("https://licence.test/admin.js"))).text();
    expect(script).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|localStorage|sessionStorage/,
    );
  });
});

describe("a short test trial", () => {
  const HOUR = 3_600_000;
  const short = { lengthMs: 2 * DAY, usageLimitMs: 8 * HOUR };

  it("signs the configured length and hours into the licence", async () => {
    const t = await setup({ trial: short });
    const licence = await t.open((await t.trial()).body);
    expect(licence.expiresAt).toBe(START + 2 * DAY);
    expect(licence.usageLimitMs).toBe(8 * HOUR);
  });

  it("records no more than the configured hours", async () => {
    const t = await setup({ trial: short });
    const doc = (await t.trial()).body;
    const { licenceId } = (await t.open(doc)) as { licenceId: string };
    const res = await t.checkInCall(doc, {
      licenceId,
      machineHash: machineA,
      nonce: "n".repeat(24),
      usedMs: 9 * HOUR,
    });
    expect(res.status).toBe(200);
    expect((await t.open(res.body)).usedMs).toBe(8 * HOUR);
  });

  it("still lets a PC with a longer, older trial check in", async () => {
    const t = await setup({ trial: short });
    const doc = (await t.trial()).body;
    const { licenceId } = (await t.open(doc)) as { licenceId: string };
    const res = await t.checkInCall(doc, {
      licenceId,
      machineHash: machineA,
      nonce: "m".repeat(24),
      usedMs: 100 * HOUR,
    });
    expect(res.status).toBe(200);
    const reply = await t.open(res.body);
    expect(reply.usedMs).toBe(8 * HOUR);
    expect((await t.open(reply.licence)).usageLimitMs).toBe(8 * HOUR);
  });
});

describe("trial settings on the worker", () => {
  it("defaults to 14 days and 112 hours", () => {
    expect(trialTerms({})).toEqual({ lengthMs: TRIAL_LENGTH, usageLimitMs: TRIAL_USAGE_LIMIT });
    expect(trialTerms({ TRIAL_DAYS: " ", TRIAL_HOURS: "" })).toEqual({
      lengthMs: TRIAL_LENGTH,
      usageLimitMs: TRIAL_USAGE_LIMIT,
    });
  });

  it("reads days and hours, fractions included", () => {
    expect(trialTerms({ TRIAL_DAYS: "2", TRIAL_HOURS: "8" })).toEqual({
      lengthMs: 2 * DAY,
      usageLimitMs: 8 * 3_600_000,
    });
    expect(trialTerms({ TRIAL_HOURS: "0.25" }).usageLimitMs).toBe(15 * 60_000);
  });

  it.each(["0", "-1", "abc", "Infinity", "9999"])("refuses TRIAL_DAYS=%s", (value) => {
    expect(() => trialTerms({ TRIAL_DAYS: value })).toThrow("TRIAL_DAYS");
  });

  it.each(["0", "-8", "eight", "10000"])("refuses TRIAL_HOURS=%s", (value) => {
    expect(() => trialTerms({ TRIAL_HOURS: value })).toThrow("TRIAL_HOURS");
  });
});

describe("licence service limits and atomicity", () => {
  type Fixture = Awaited<ReturnType<typeof setup>>;

  async function startFor(t: Fixture, address: string, machineHash: string) {
    await t.call("/v1/trial/start", { email: address, machineHash });
    return t.sent.at(-1)?.code ?? "";
  }

  const verify = (t: Fixture, address: string, machineHash: string, code: string) =>
    t.call("/v1/trial/verify", { email: address, machineHash, code });

  it("gives one trial when one email verifies on two machines at the same moment", async () => {
    const t = await setup();
    const codeA = await startFor(t, email, machineA);
    const codeB = await startFor(t, email, machineB);
    const replies = await Promise.all([
      verify(t, email, machineA, codeA),
      verify(t, email, machineB, codeB),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await t.admin("/v1/admin/testers", {})).body.testers).toHaveLength(1);
  });

  it("gives one trial when two emails verify on one machine at the same moment", async () => {
    const t = await setup();
    const other = "other@example.com";
    const first = await startFor(t, email, machineA);
    const second = await startFor(t, other, machineA);
    const replies = await Promise.all([
      verify(t, email, machineA, first),
      verify(t, other, machineA, second),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("keeps blocking a second trial after the first trial is converted", async () => {
    const t = await setup();
    const { licenceId } = await t.open((await t.trial()).body);
    await t.admin("/v1/admin/convert", { licenceId, kind: "free" });
    expect((await t.trial(email, machineB)).status).toBe(409);
    expect((await t.trial("other@example.com", machineA)).status).toBe(409);
  });

  it("refuses a second trial row for a claimed machine or email at the store", async () => {
    const t = await setup();
    const row = (emailHash: string, machineHash: string, id: string): LicenceRecord => ({
      licenceId: id,
      kind: "trial",
      emailHash,
      machineHash,
      issuedAt: START,
      startsAt: START,
      expiresAt: START + TRIAL_LENGTH,
      updatesUntil: null,
      redeemCodeHash: null,
    });
    expect(await t.store.createTrial(row("e1", "m1", "l1"), "a@example.com")).toBe("created");
    expect(await t.store.createTrial(row("e2", "m1", "l2"), "b@example.com")).toBe("conflict");
    expect(await t.store.createTrial(row("e1", "m2", "l3"), "a@example.com")).toBe("conflict");
    expect(await t.store.getLicence("l2")).toBeNull();
    expect(await t.store.getLicence("l3")).toBeNull();
  });

  it("lets the same machine retry with the same code after a failed save", async () => {
    const t = await setup();
    const code = await startFor(t, email, machineA);
    const save = t.store.createTrial.bind(t.store);
    let failing = true;
    t.store.createTrial = async (record, address) => {
      if (failing) throw new Error("storage down");
      return save(record, address);
    };
    expect((await verify(t, email, machineA, code)).status).toBe(500);
    failing = false;
    const retry = await verify(t, email, machineA, code);
    expect(retry.status).toBe(200);
    const again = await verify(t, email, machineA, code);
    expect((await t.open(again.body)).licenceId).toBe((await t.open(retry.body)).licenceId);
  });

  it("counts every wrong guess made at the same moment", async () => {
    const t = await setup();
    const code = await startFor(t, email, machineA);
    const wrong = code === "000000" ? "111111" : "000000";
    await Promise.all(Array.from({ length: 8 }, () => verify(t, email, machineA, wrong)));
    const key = `${await hashEmail(email)}:${machineA}`;
    expect((await t.store.consumeCodeAttempt(key))?.attempts).toBe(9);
    expect((await verify(t, email, machineA, code)).status).toBe(400);
  });

  it("does not give a locked code fresh guesses by asking for another one", async () => {
    const t = await setup();
    const first = await startFor(t, email, machineA);
    const wrong = first === "000000" ? "111111" : "000000";
    for (let i = 0; i < CODE_ATTEMPTS; i++) await verify(t, email, machineA, wrong);
    const mailsBefore = t.sent.length;
    expect((await t.call("/v1/trial/start", { email, machineHash: machineA })).status).toBe(202);
    expect(t.sent).toHaveLength(mailsBefore);
    expect((await verify(t, email, machineA, first)).status).toBe(400);
    t.clock.at += CODE_LIFETIME + 1;
    const fresh = await startFor(t, email, machineA);
    expect((await verify(t, email, machineA, fresh)).status).toBe(200);
  });

  it("caps global trial starts per email across machines at 10 per hour to prevent mail bombing", async () => {
    const t = await setup();
    for (let i = 0; i < 10; i++) {
      const machineHash = i.toString(16).padStart(64, "0");
      expect((await t.call("/v1/trial/start", { email, machineHash })).status).toBe(202);
    }
    expect((await t.call("/v1/trial/start", { email, machineHash: machineB })).status).toBe(429);
    // An unrelated email from a distinct client IP still succeeds.
    expect(
      (
        await t.call(
          "/v1/trial/start",
          { email: "fresh@example.com", machineHash: machineB },
          { "cf-connecting-ip": "203.0.113.11" },
        )
      ).status,
    ).toBe(202);
  });

  it("rate limits trial starts per client address", async () => {
    const t = await setup();
    const from = { "cf-connecting-ip": "203.0.113.9" };
    for (let i = 0; i < 20; i++) {
      const machineHash = i.toString(16).padStart(64, "1");
      const reply = await t.call(
        "/v1/trial/start",
        { email: `u${i}@example.com`, machineHash },
        from,
      );
      expect(reply.status).toBe(202);
    }
    const late = { email: "late@example.com", machineHash: machineB };
    expect((await t.call("/v1/trial/start", late, from)).status).toBe(429);
    const elsewhere = { "cf-connecting-ip": "203.0.113.10" };
    expect((await t.call("/v1/trial/start", late, elsewhere)).status).toBe(202);
  });

  it("answers within the mail timeout when the mail provider never replies", async () => {
    const t = await setup({
      mailer: { sendCode: () => new Promise<void>(() => {}) },
      mailTimeoutMs: 20,
    });
    const reply = await t.call("/v1/trial/start", { email, machineHash: machineA });
    expect(reply).toEqual({ status: 503, body: { error: "mail_unavailable" } });
  });

  it("reports a failing mail provider as unavailable rather than a server error", async () => {
    const t = await setup({
      mailer: {
        sendCode: async () => {
          throw new Error("mail 500");
        },
      },
    });
    const reply = await t.call("/v1/trial/start", { email, machineHash: machineA });
    expect(reply).toEqual({ status: 503, body: { error: "mail_unavailable" } });
  });

  it("does not let strangers use up a licence allowance", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const { licenceId } = (await t.open(trialRes.body)) as { licenceId: string };
    const nonce = "n".repeat(24);
    for (let i = 0; i < 130; i++) {
      await t.call("/v1/checkin", {
        licenceId,
        machineHash: machineB,
        nonce,
        proof: "p".repeat(43),
      });
    }
    expect(
      (await t.checkInCall(trialRes.body, { licenceId, machineHash: machineA, nonce })).status,
    ).toBe(200);
  });

  it("rejects unknown fields on public routes", async () => {
    const t = await setup();
    const extra = { extra: 1 };
    expect(
      (await t.call("/v1/trial/start", { email, machineHash: machineA, ...extra })).status,
    ).toBe(400);
    expect(
      (
        await t.call("/v1/licence/redeem", {
          code: "x".repeat(22),
          machineHash: machineA,
          kind: "full",
        })
      ).status,
    ).toBe(400);
  });

  it("sets a locked-down policy on API replies too", async () => {
    const t = await setup();
    const reply = await t.handle(new Request("https://licence.test/v1/nope", { method: "POST" }));
    expect(reply.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(reply.headers.get("x-frame-options")).toBe("DENY");
  });
});

describe("licence admin access", () => {
  it("counts wrong tokens, locks the address out after ten, and logs each", async () => {
    const t = await setup();
    const wrong = "w".repeat(40);
    const from = { "cf-connecting-ip": "198.51.100.7", authorization: `Bearer ${wrong}` };
    for (let i = 0; i < 10; i++) {
      expect((await t.call("/v1/admin/testers", {}, from)).status).toBe(401);
    }
    expect((await t.call("/v1/admin/testers", {}, from)).status).toBe(429);
    expect(t.logged.filter((e) => e.event === "admin_denied")).toHaveLength(10);
    expect(t.logged.some((e) => e.event === "admin_blocked")).toBe(true);
    expect(JSON.stringify(t.logged)).not.toContain(wrong);
    const elsewhere = { ...from, "cf-connecting-ip": "198.51.100.8" };
    expect((await t.call("/v1/admin/testers", {}, elsewhere)).status).toBe(401);
  });

  it("answers 401 before 405 so admin routes do not reveal themselves", async () => {
    const t = await setup();
    const reply = await t.handle(new Request("https://licence.test/v1/admin/issue"));
    expect(reply.status).toBe(401);
  });

  it("keeps the read token from minting, and records each admin action", async () => {
    const readToken = "r".repeat(40);
    const t = await setup({ readToken });
    const read = { authorization: `Bearer ${readToken}`, "cf-connecting-ip": "192.0.2.4" };
    expect((await t.call("/v1/admin/testers", {}, read)).status).toBe(200);
    expect((await t.call("/v1/admin/issue", { kind: "full" }, read)).status).toBe(403);
    const minted = await t.admin("/v1/admin/issue", { kind: "full" });
    expect(minted.status).toBe(200);
    expect(t.store.adminEvents.map((e) => [e.action, e.scope])).toEqual([
      ["/v1/admin/testers", "read"],
      ["/v1/admin/issue", "forbidden"],
      ["/v1/admin/issue", "mint"],
    ]);
    expect(JSON.stringify(t.store.adminEvents)).not.toContain(minted.body.code as string);
  });

  it("refuses a read token that is too short", async () => {
    const t = await setup({ readToken: "short" });
    const reply = await t.call("/v1/admin/testers", {}, { authorization: "Bearer short" });
    expect(reply.status).toBe(401);
  });
});

describe("licence service hardening", () => {
  it("sets strict-transport-security on admin pages, scripts, and JSON replies", async () => {
    const t = await setup();
    for (const req of [
      new Request("https://licence.test/admin"),
      new Request("https://licence.test/admin.js"),
      new Request("https://licence.test/health"),
    ]) {
      const res = await t.handle(req);
      expect(res.headers.get("strict-transport-security")).toContain("max-age=63072000");
    }
  });

  it("refuses an impossible usedMs and records no more than the trial allows", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const { licenceId } = (await t.open(trialRes.body)) as { licenceId: string };
    const nonce = "n".repeat(24);
    expect(
      (
        await t.call("/v1/checkin", {
          licenceId,
          machineHash: machineA,
          nonce,
          usedMs: MAX_REPORTED_USE + 1,
          proof: "p".repeat(43),
        })
      ).status,
    ).toBe(400);

    const proof = await t.proofFor(
      trialRes.body,
      `checkin:${licenceId}:${machineA}:${nonce}:${TRIAL_USAGE_LIMIT * 2}`,
    );
    const out = await t.service.checkIn(licenceId, machineA, nonce, TRIAL_USAGE_LIMIT * 2, proof);
    expect(out.ok).toBe(true);
    if (out.ok) {
      const opened = await t.open(out.value);
      expect(opened.usedMs).toBe(TRIAL_USAGE_LIMIT);
    }
  });

  it("requires valid proof-of-possession HMAC on checkin, feedback, and consent", async () => {
    const t = await setup();
    const trialRes = await t.trial();
    const { licenceId } = (await t.open(trialRes.body)) as { licenceId: string };
    expect(
      (
        await t.call("/v1/checkin", {
          licenceId,
          machineHash: machineA,
          nonce: "n".repeat(24),
          proof: "f".repeat(43),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.call("/v1/feedback", {
          licenceId,
          machineHash: machineA,
          body: "hello",
          appVersion: "1.0.0",
          proof: "f".repeat(43),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.call("/v1/consent", {
          licenceId,
          machineHash: machineA,
          kind: "name",
          granted: true,
          quote: "",
          displayName: "A",
          proof: "f".repeat(43),
        })
      ).status,
    ).toBe(404);
  });

  it("enforces per-IP rate limiting before boundLicence lookup", async () => {
    const t = await setup();
    let hits = 0;
    const origGet = t.store.getLicence.bind(t.store);
    t.store.getLicence = async (id: string) => {
      hits += 1;
      return origGet(id);
    };
    const ipHeader = { "cf-connecting-ip": "203.0.113.99" };
    for (let i = 0; i < 300; i++) {
      await t.call(
        "/v1/checkin",
        {
          licenceId: "X".repeat(22),
          machineHash: machineA,
          nonce: "n".repeat(24),
          proof: "p".repeat(43),
        },
        ipHeader,
      );
    }
    const hitsBefore = hits;
    const limited = await t.call(
      "/v1/checkin",
      {
        licenceId: "X".repeat(22),
        machineHash: machineA,
        nonce: "n".repeat(24),
        proof: "p".repeat(43),
      },
      ipHeader,
    );
    expect(limited.status).toBe(429);
    expect(hits).toBe(hitsBefore);
  });

  it("never bypasses IP limits when cf-connecting-ip is missing or invalid, and logs client on 429", async () => {
    const t = await setup();
    for (let i = 0; i < 20; i++) {
      const machineHash = i.toString(16).padStart(64, "2");
      const reply = await t.call(
        "/v1/trial/start",
        { email: `anon${i}@example.com`, machineHash },
        { "cf-connecting-ip": "not-an-ip, 1.2.3.4" },
      );
      expect(reply.status).toBe(202);
    }
    const blocked = await t.call("/v1/trial/start", {
      email: "anon21@example.com",
      machineHash: machineB,
    });
    expect(blocked.status).toBe(429);
    expect(t.logged).toContainEqual({
      event: "rate_limited",
      path: "/v1/trial/start",
      client: "unknown",
    });

    const strict = await setup({ strictClientIp: true });
    const rejected = await strict.call(
      "/v1/trial/start",
      { email, machineHash: machineA },
      { "cf-connecting-ip": "bad ip" },
    );
    expect(rejected).toEqual({ status: 400, body: { error: "invalid_client_ip" } });
  });

  it("caps streamed request bodies at 16 KB even without content-length", async () => {
    const t = await setup();
    const oversized = JSON.stringify({ email, machineHash: machineA, pad: "x".repeat(20_000) });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(oversized);
        controller.enqueue(bytes.subarray(0, 8192));
        controller.enqueue(bytes.subarray(8192));
        controller.close();
      },
    });
    const res = await t.handle(
      new Request("https://licence.test/v1/trial/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stream,
        // @ts-expect-error duplex is required by undici for streaming request bodies
        duplex: "half",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("caches GET /health probes for 30s without caching failures", async () => {
    const t = await setup({ healthCacheMs: 30_000 });
    let pings = 0;
    const origPing = t.store.ping.bind(t.store);
    t.store.ping = async () => {
      pings += 1;
      return origPing();
    };
    expect((await t.handle(new Request("https://licence.test/health"))).status).toBe(200);
    expect((await t.handle(new Request("https://licence.test/health"))).status).toBe(200);
    expect(pings).toBe(1);

    t.clock.at += 31_000;
    expect((await t.handle(new Request("https://licence.test/health"))).status).toBe(200);
    expect(pings).toBe(2);
  });

  it("persists admin_denied audit events with normalized client IP", async () => {
    const t = await setup();
    const res = await t.call(
      "/v1/admin/testers",
      {},
      { "cf-connecting-ip": "2001:0db8::1", authorization: "Bearer " + "w".repeat(40) },
    );
    expect(res.status).toBe(401);
    expect(t.store.adminEvents).toContainEqual(
      expect.objectContaining({
        action: "/v1/admin/testers",
        scope: "denied",
        client: "2001:db8::1",
      }),
    );
  });

  it("persists admin_forbidden and admin_blocked audit events", async () => {
    const readToken = "r".repeat(40);
    const t = await setup({ readToken });
    const forbiddenRes = await t.call(
      "/v1/admin/convert",
      { licenceId: "x".repeat(22), kind: "full" },
      { "cf-connecting-ip": "192.0.2.44", authorization: `Bearer ${readToken}` },
    );
    expect(forbiddenRes.status).toBe(403);
    expect(t.store.adminEvents).toContainEqual(
      expect.objectContaining({
        action: "/v1/admin/convert",
        scope: "forbidden",
        client: "192.0.2.44",
      }),
    );

    const wrongHeaders = {
      "cf-connecting-ip": "198.51.100.77",
      authorization: "Bearer " + "w".repeat(40),
    };
    for (let i = 0; i < 9; i++) {
      expect((await t.call("/v1/admin/testers", {}, wrongHeaders)).status).toBe(401);
    }
    const concurrent = await Promise.all([
      t.call("/v1/admin/testers", {}, wrongHeaders),
      t.call("/v1/admin/testers", {}, wrongHeaders),
      t.call("/v1/admin/testers", {}, wrongHeaders),
    ]);
    expect(concurrent.some((r) => r.status === 429)).toBe(true);
    expect(t.store.adminEvents).toContainEqual(
      expect.objectContaining({
        action: "/v1/admin/testers",
        scope: "blocked",
        client: "198.51.100.77",
      }),
    );
  });

  it("scopes D1Store.listTesters consent query to selected licence rows", async () => {
    const queries: string[] = [];
    const fakeDb: D1Like = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          bind() {
            return this;
          },
          async first() {
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            return {};
          },
        };
      },
      async batch() {
        return [];
      },
    };
    await new D1Store(fakeDb).listTesters();
    const consentQuery = queries.find((q) => q.includes("FROM consent"));
    expect(consentQuery).toContain(
      "WHERE licence_id IN (SELECT licence_id FROM licence ORDER BY issued_at DESC LIMIT 1000)",
    );
  });

  it("worker accepts STRICT_CF_IP='1' and 'true' while keeping other values non-strict", async () => {
    const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString(
      "base64url",
    );
    const noopDb: D1Like = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            return {};
          },
        };
      },
      async batch() {
        return [];
      },
    };

    for (const [value, expectedError] of [
      ["1", "invalid_client_ip"],
      ["true", "invalid_client_ip"],
      ["0", "invalid_request"],
      [undefined, "invalid_request"],
    ] as const) {
      vi.resetModules();
      const { default: worker } = await import("../src/worker");
      const res = await worker.fetch(
        new Request("https://licence.test/v1/trial/start", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "{}",
        }),
        {
          DB: noopDb,
          SIGNING_KEY_PKCS8: pkcs8,
          SIGNING_KID: "test",
          ADMIN_TOKEN: "a".repeat(32),
          MAIL_API_KEY: "test",
          MAIL_FROM: "Modulus <trial@example.com>",
          STRICT_CF_IP: value,
        },
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: expectedError });
    }
  });
});
