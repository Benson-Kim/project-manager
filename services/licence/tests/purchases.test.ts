import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Like, D1Statement } from "../src/d1-store";
import worker, { type Env } from "../src/worker";

const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17, 12);
const at = (offset = 0) => new Date(NOW + offset).toISOString();
const ident = (prefix: string, letter: string) => `${prefix}_${letter.repeat(26)}`;
const TXN = ident("txn", "a");
const SUB = ident("sub", "b");
const CTM = ident("ctm", "c");
const PRICES = {
  perpetual: ident("pri", "p"),
  monthly: ident("pri", "m"),
  yearly: ident("pri", "y"),
};
const SECRET = "pdl_ntfset_test";
const ADMIN = "admin-token-for-tests-0123456789abcdef";
const machine = (letter: string) => letter.repeat(64);

/** The real SQL on a real SQLite, behind the part of D1's interface the service uses. */
function d1(): D1Like {
  const db = new DatabaseSync(":memory:");
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  db.exec(read("schema.sql"));
  for (const name of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    db.exec(read(`migrations/${name}`));
  }
  const statement = (sql: string, values: unknown[] = []): D1Statement => {
    const args = values as (string | number | null)[];
    return {
      bind: (...next) => statement(sql, next),
      first: async <T>() => (db.prepare(sql).get(...args) as T | undefined) ?? null,
      all: async <T>() => ({ results: db.prepare(sql).all(...args) as T[] }),
      run: async () => db.prepare(sql).run(...args),
    };
  };
  return {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        for (const each of statements) await each.run();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

let env: Env;
let mails: { to: string[]; text: string }[];
let mailFails: boolean;
let subscription: Record<string, unknown>;
let fetchHandler: typeof worker.fetch;

const codesIn = (text: string) => text.match(/^[A-Za-z0-9_-]{22}$/gm) ?? [];

function activeSubscription(quantity: number, changes: Record<string, unknown> = {}) {
  return {
    id: SUB,
    status: "active",
    customer_id: CTM,
    items: [{ price: { id: PRICES.monthly }, quantity }],
    current_billing_period: { starts_at: at(), ends_at: at(30 * DAY) },
    updated_at: at(),
    ...changes,
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  mails = [];
  mailFails = false;
  subscription = activeSubscription(1);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.resend.com/emails") {
      if (mailFails) return new Response("", { status: 500 });
      mails.push(JSON.parse(String(init?.body)) as { to: string[]; text: string });
      return Response.json({});
    }
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer pdl_sdbx_apikey_test");
    if (url === `https://sandbox-api.paddle.com/customers/${CTM}`) {
      return Response.json({ data: { id: CTM, email: "buyer@example.com" } });
    }
    if (url === `https://sandbox-api.paddle.com/subscriptions/${SUB}`) {
      return Response.json({ data: subscription });
    }
    throw new Error(`unexpected ${url}`);
  });
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  env = {
    DB: d1(),
    SIGNING_KEY_PKCS8: Buffer.from(
      await crypto.subtle.exportKey("pkcs8", keys.privateKey),
    ).toString("base64url"),
    SIGNING_KID: "test",
    ADMIN_TOKEN: ADMIN,
    MAIL_API_KEY: "mail",
    MAIL_FROM: "Modulus <a@example.com>",
    PADDLE_ENVIRONMENT: "sandbox",
    PADDLE_PRICES: JSON.stringify(PRICES),
    PADDLE_CLIENT_TOKEN: "test_client",
    PADDLE_API_KEY: "pdl_sdbx_apikey_test",
    PADDLE_WEBHOOK_SECRET: SECRET,
    PURCHASE_CODE_KEY: "k".repeat(43),
  };
  vi.resetModules();
  fetchHandler = (await import("../src/worker")).default.fetch;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sign = (raw: string, ts = Math.floor(NOW / 1000), secret = SECRET) =>
  `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex")}`;

async function deliver(
  type: string,
  data: Record<string, unknown>,
  occurredAt = at(),
  signature?: (raw: string) => string,
) {
  const raw = JSON.stringify({ event_type: type, occurred_at: occurredAt, data });
  const response = await fetchHandler(
    new Request("https://licence.test/v1/paddle/webhook", {
      method: "POST",
      headers: { "paddle-signature": (signature ?? sign)(raw) },
      body: raw,
    }),
    env,
  );
  return response.status;
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetchHandler(
    new Request(`https://licence.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** Redeeming again on the same PC returns the licence as it stands, which is what a test needs. */
async function redeem(code: string, letter = "a") {
  const reply = await post("/v1/licence/redeem", { code, machineHash: machine(letter) });
  if (reply.status !== 200) return null;
  return JSON.parse(
    Buffer.from(String(reply.body.payload), "base64url").toString("utf8"),
  ) as Record<string, unknown>;
}

const perpetual = (quantity = 1) => ({
  id: TXN,
  customer_id: CTM,
  subscription_id: null,
  items: [{ price: { id: PRICES.perpetual }, quantity }],
});
const payment = { id: TXN, customer_id: CTM, subscription_id: SUB, items: [] };
const refund = {
  id: ident("adj", "d"),
  action: "refund",
  type: "full",
  status: "approved",
  transaction_id: TXN,
  subscription_id: null,
  customer_id: CTM,
};

describe("a one-off purchase", () => {
  it("mails one working, perpetual code per PC", async () => {
    expect(await deliver("transaction.completed", perpetual(3))).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toEqual(["buyer@example.com"]);
    const codes = codesIn(mails[0]?.text ?? "");
    expect(new Set(codes).size).toBe(3);
    expect(await redeem(codes[0]!, "a")).toMatchObject({ kind: "full", expiresAt: null });
    expect(await redeem(codes[0]!, "b")).toBeNull();
    expect(await redeem(codes[1]!, "b")).toMatchObject({ kind: "full", expiresAt: null });
  });

  it("issues nothing twice when Paddle repeats the event", async () => {
    await deliver("transaction.completed", perpetual());
    const [code] = codesIn(mails[0]?.text ?? "");
    await redeem(code!, "a");
    expect(await deliver("transaction.completed", perpetual())).toBe(200);
    expect(mails).toHaveLength(1);
    expect(await redeem(code!, "b")).toBeNull();
  });

  it("asks Paddle to retry when the mail fails, then mails the same licence", async () => {
    mailFails = true;
    expect(await deliver("transaction.completed", perpetual())).toBe(500);
    mailFails = false;
    expect(await deliver("transaction.completed", perpetual())).toBe(200);
    expect(await redeem(codesIn(mails[0]?.text ?? "")[0]!)).toMatchObject({ expiresAt: null });
  });

  it("ends on a full refund, also when the refund arrives first or the payment is repeated", async () => {
    await deliver("transaction.completed", perpetual());
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    await deliver("adjustment.updated", refund, at(DAY));
    expect(await redeem(code)).toMatchObject({ expiresAt: NOW + DAY });
    await deliver("transaction.completed", perpetual());
    expect(await redeem(code)).toMatchObject({ expiresAt: NOW + DAY });

    const other = ident("txn", "e");
    await deliver("adjustment.created", { ...refund, transaction_id: other }, at(DAY));
    await deliver("transaction.completed", { ...perpetual(), id: other });
    expect(mails).toHaveLength(1);
  });

  it("keeps working through a partial or unapproved refund, and after a won chargeback", async () => {
    await deliver("transaction.completed", perpetual());
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    await deliver("adjustment.created", { ...refund, type: "partial" }, at(1000));
    await deliver("adjustment.created", { ...refund, status: "pending_approval" }, at(1000));
    expect(await redeem(code)).toMatchObject({ expiresAt: null });
    await deliver("adjustment.created", { ...refund, action: "chargeback" }, at(2000));
    expect(await redeem(code)).toMatchObject({ expiresAt: NOW + 2000 });
    await deliver("adjustment.created", { ...refund, action: "chargeback_reverse" }, at(3000));
    expect(await redeem(code)).toMatchObject({ expiresAt: null });
  });

  it("ignores products that are not Modulus", async () => {
    const other = [{ price: { id: ident("pri", "z") }, quantity: 1 }];
    expect(await deliver("transaction.completed", { ...perpetual(), items: other })).toBe(200);
    expect(mails).toHaveLength(0);
  });

  it("is mailed again on request, by an admin only", async () => {
    await deliver("transaction.completed", perpetual(2));
    const path = "/v1/admin/purchase/resend";
    expect((await post(path, { purchaseId: TXN })).status).toBe(401);
    const admin = { authorization: `Bearer ${ADMIN}` };
    expect((await post(path, { purchaseId: TXN }, admin)).status).toBe(200);
    expect(mails[1]?.text).toBe(mails[0]?.text);
    expect((await post(path, { purchaseId: SUB }, admin)).status).toBe(404);
  });
});

describe("a subscription", () => {
  const end = (days: number) => NOW + days * DAY;

  it("is dated to the paid period plus a week, and moves on with each renewal", async () => {
    await deliver("subscription.created", { id: SUB });
    expect(mails).toHaveLength(0);
    await deliver("transaction.completed", payment);
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    expect(await redeem(code)).toMatchObject({ kind: "full", expiresAt: end(37) });

    subscription = activeSubscription(1, {
      current_billing_period: { starts_at: at(30 * DAY), ends_at: at(60 * DAY) },
      updated_at: at(30 * DAY),
    });
    await deliver("transaction.completed", { ...payment, id: ident("txn", "f") });
    expect(await redeem(code)).toMatchObject({ expiresAt: end(67) });
    expect(mails).toHaveLength(1);
  });

  it("gives an unpaid renewal a week, then stops; cancelling stops it at once", async () => {
    await deliver("transaction.completed", payment);
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    subscription = activeSubscription(1, {
      status: "past_due",
      current_billing_period: { starts_at: at(30 * DAY), ends_at: at(60 * DAY) },
      updated_at: at(30 * DAY),
    });
    await deliver("subscription.past_due", { id: SUB });
    expect(await redeem(code)).toMatchObject({ expiresAt: end(37) });
    subscription = activeSubscription(1, {
      status: "canceled",
      current_billing_period: null,
      canceled_at: at(33 * DAY),
      updated_at: at(33 * DAY),
    });
    await deliver("subscription.canceled", { id: SUB });
    expect(await redeem(code)).toMatchObject({ expiresAt: end(33) });
  });

  it("mails only the new codes when PCs are added, and ends the last ones when removed", async () => {
    await deliver("transaction.completed", payment);
    subscription = activeSubscription(3, { updated_at: at(1000) });
    await deliver("subscription.updated", { id: SUB });
    const first = codesIn(mails[0]?.text ?? "");
    const added = codesIn(mails[1]?.text ?? "");
    expect(added).toHaveLength(2);
    expect(added).not.toContain(first[0]);

    subscription = activeSubscription(2, { updated_at: at(2000) });
    await deliver("subscription.updated", { id: SUB });
    expect(await redeem(added[0]!, "b")).toMatchObject({ expiresAt: end(37) });
    expect(await redeem(added[1]!, "c")).toMatchObject({ expiresAt: NOW + 2000 });
  });

  it("never goes back to a state older than the one it has", async () => {
    await deliver("transaction.completed", payment);
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    subscription = activeSubscription(1, {
      status: "canceled",
      canceled_at: at(-DAY),
      updated_at: at(-DAY),
    });
    await deliver("subscription.canceled", { id: SUB });
    expect(await redeem(code)).toMatchObject({ expiresAt: end(37) });
  });
});

describe("the webhook", () => {
  it("refuses a wrong, missing, stale or tampered signature", async () => {
    const stale = Math.floor(NOW / 1000) - 120;
    for (const signature of [
      (raw: string) => sign(raw, undefined, "other"),
      () => "",
      (raw: string) => sign(raw, stale),
      (raw: string) => sign(`${raw} `),
    ]) {
      expect(await deliver("transaction.completed", perpetual(), at(), signature)).toBe(401);
    }
    expect(mails).toHaveLength(0);
  });

  it("accepts either signature while the secret is being rotated", async () => {
    const rotating = (raw: string) => {
      const [ts, h1] = sign(raw).split(";");
      return `${ts};h1=${"0".repeat(64)};${h1}`;
    };
    expect(await deliver("transaction.completed", perpetual(), at(), rotating)).toBe(200);
    expect(mails).toHaveLength(1);
  });
});

describe("the buy page", () => {
  const get = (path: string) => fetchHandler(new Request(`https://licence.test${path}`), env);

  it("is served with the public settings only", async () => {
    const response = await get("/buy");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("https://*.paddle.com");
    const html = await response.text();
    expect(html).toContain(PRICES.yearly);
    for (const secret of [SECRET, "pdl_sdbx_apikey_test", env.PURCHASE_CODE_KEY ?? ""]) {
      expect(html).not.toContain(secret);
    }
    expect((await get("/buy.js")).status).toBe(200);
  });

  it("does not exist, nor does the webhook, until Paddle is set up", async () => {
    env.PADDLE_ENVIRONMENT = undefined;
    expect((await get("/buy")).status).toBe(404);
    expect(await deliver("transaction.completed", perpetual())).toBe(404);
  });
});

const admin = (path: string, body: unknown) =>
  post(path, body, { authorization: `Bearer ${ADMIN}` });

async function handLicence() {
  const { code } = (await admin("/v1/admin/issue", { kind: "full" })).body as { code: string };
  const licence = await redeem(code);
  return { code, licenceId: String(licence?.licenceId), pop: String(licence?.pop) };
}

async function checkInStatus({ licenceId, pop }: { licenceId: string; pop: string }) {
  const nonce = "n".repeat(24);
  const canonical = `checkin:${licenceId}:${machine("a")}:${nonce}:0`;
  const proof = createHmac("sha256", pop).update(canonical).digest("base64url");
  const body = { licenceId, machineHash: machine("a"), nonce, usedMs: 0, proof };
  return (await post("/v1/checkin", body)).status;
}

const listed = async () =>
  (await admin("/v1/admin/testers", {})).body as { warnings: string[]; trial: unknown };

describe("changing a licence to a trial", () => {
  it("is refused for a bought licence, whatever the request confirms", async () => {
    await deliver("transaction.completed", perpetual());
    const code = codesIn(mails[0]?.text ?? "")[0]!;
    const licenceId = String((await redeem(code))?.licenceId);
    const change = { licenceId, kind: "trial", confirm: licenceId };
    expect(await admin("/v1/admin/convert", change)).toEqual({
      status: 409,
      body: { error: "not_convertible" },
    });
    expect(await redeem(code)).toMatchObject({ kind: "full", expiresAt: null });
  });

  it("records the new kind for a licence issued by hand", async () => {
    const { licenceId } = await handLicence();
    const change = { licenceId, kind: "trial", confirm: licenceId };
    expect((await admin("/v1/admin/convert", change)).status).toBe(200);
    const { results } = await env.DB.prepare(
      "SELECT detail FROM admin_event WHERE action = '/v1/admin/convert'",
    ).all<{ detail: string }>();
    expect(results.map((r) => JSON.parse(r.detail))).toEqual([{ licenceId, kind: "trial" }]);
  });
});

describe("a setting the owner got wrong", () => {
  const set = (name: string, value: string | undefined) =>
    void ((env as unknown as Record<string, unknown>)[name] = value);
  const send = (path: string, init?: RequestInit) =>
    fetchHandler(new Request(`https://licence.test${path}`, init), env);

  it.each([
    ["PADDLE_API_KEY", undefined],
    ["PADDLE_CLIENT_TOKEN", "live_client"],
    ["PADDLE_PRICES", "pdl_pasted_in_the_wrong_place"],
    ["PADDLE_PRICES", '{"monthly":[]}'],
    ["PADDLE_PRICES", '{"pdl_pasted_as_a_plan":"x"}'],
    ["PADDLE_ENVIRONMENT", "Live"],
  ])("in %s switches off selling only", async (name, value) => {
    set(name, value);
    expect(await checkInStatus(await handLicence())).toBe(200);
    expect((await send("/buy")).status).toBe(503);
    expect((await send("/buy.js")).status).toBe(503);
    expect(await deliver("transaction.completed", perpetual())).toBe(503);
    const health = await send("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", selling: "unavailable" });
    const resend = await send("/v1/admin/purchase/resend", {
      method: "POST",
      headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" },
      body: JSON.stringify({ purchaseId: TXN }),
    });
    expect(resend.status).toBe(503);
    const { warnings } = await listed();
    expect(warnings).toContainEqual(expect.stringMatching(`^Selling is off: .*${name}`));
    expect(JSON.stringify(warnings)).not.toContain("pdl_pasted");
    expect(mails).toHaveLength(0);
  });

  it("in the trial length leaves the usual trial and the check-ins", async () => {
    env.TRIAL_HOURS = "eight";
    expect(await checkInStatus(await handLicence())).toBe(200);
    const { trial, warnings } = await listed();
    expect(trial).toEqual({ lengthMs: 14 * DAY, usageLimitMs: 112 * 60 * 60 * 1000 });
    expect(warnings).toContainEqual(expect.stringContaining("TRIAL_HOURS"));
  });

  it.each([
    [undefined, true],
    ["too-short", true],
    ["p".repeat(43), false],
  ])("check-ins work with PROOF_KEY %j, and the owner is told if unused", async (value, told) => {
    set("PROOF_KEY", value);
    expect(await checkInStatus(await handLicence())).toBe(200);
    expect((await listed()).warnings.some((w) => w.startsWith("PROOF_KEY"))).toBe(told);
  });

  it("in a retired signing key is reported and stops nothing", async () => {
    set("RETIRED_SIGNING_KEYS_PKCS8", "not-a-key");
    expect(await checkInStatus(await handLicence())).toBe(200);
    expect((await listed()).warnings).toContainEqual(
      expect.stringContaining("RETIRED_SIGNING_KEYS_PKCS8"),
    );
  });
});

describe("a price that has changed", () => {
  const NEW = ident("pri", "n");
  const ELSEWHERE = ident("pri", "z");
  const item = (priceId: string, quantity: number) => ({ price: { id: priceId }, quantity });
  const end = (days: number) => NOW + days * DAY;
  const renewed = { current_billing_period: { starts_at: at(30 * DAY), ends_at: at(60 * DAY) } };

  /** A new worker on the same database, as after the owner edits PADDLE_PRICES. */
  async function relist(prices: Record<string, string | string[]>) {
    env.PADDLE_PRICES = JSON.stringify(prices);
    vi.resetModules();
    fetchHandler = (await import("../src/worker")).default.fetch;
  }
  const dropMonthly = () => relist({ ...PRICES, monthly: NEW });

  async function subscribe(quantity: number) {
    subscription = activeSubscription(quantity);
    await deliver("transaction.completed", payment);
    return codesIn(mails[0]?.text ?? "");
  }

  function change(items: unknown[], updated = 1000, changes: Record<string, unknown> = {}) {
    subscription = activeSubscription(0, { items, updated_at: at(updated), ...changes });
    return deliver("subscription.updated", { id: SUB });
  }

  async function ends(codes: string[]) {
    const dates: unknown[] = [];
    for (const [index, code] of codes.entries()) {
      dates.push((await redeem(code, "abcdef"[index]))?.expiresAt);
    }
    return dates;
  }

  const unlisted = () =>
    vi
      .mocked(console.log)
      .mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string; prices?: string })
      .filter((entry) => entry.event === "paddle_unlisted_price")
      .map((entry) => entry.prices);

  it("is honoured in full while its earlier ID stays listed, and is not sold", async () => {
    await relist({ ...PRICES, monthly: [NEW, PRICES.monthly] });
    const codes = await subscribe(2);
    await change([item(PRICES.monthly, 3)]);
    expect(codesIn(mails[1]?.text ?? "")).toHaveLength(1);
    await change([item(PRICES.monthly, 1)], 2000);
    expect(await ends(codes)).toEqual([end(37), NOW + 2000]);
    expect(unlisted()).toEqual([]);
    const page = await fetchHandler(new Request("https://licence.test/buy"), env);
    const html = await page.text();
    expect(html).toContain(NEW);
    expect(html).not.toContain(PRICES.monthly);
  });

  it("keeps every PC and still renews them when its ID is left out, and says so", async () => {
    const codes = await subscribe(2);
    await dropMonthly();
    expect(await change([item(PRICES.monthly, 2)], 1000, renewed)).toBe(200);
    expect(await ends(codes)).toEqual([end(67), end(67)]);
    expect(unlisted()).toEqual([PRICES.monthly]);
  });

  it.each([
    ["canceled", { status: "canceled", canceled_at: at(33 * DAY) }, end(33)],
    ["paused", { status: "paused", paused_at: at(20 * DAY) }, end(20)],
  ])("still stops when %s", async (_, changes, stops) => {
    const codes = await subscribe(2);
    await dropMonthly();
    await change([item(PRICES.monthly, 2)], 1000, changes);
    expect(await ends(codes)).toEqual([stops, stops]);
  });

  it.each([
    ["moved to another product", [item(ELSEWHERE, 1)]],
    ["part known and part not", [item(NEW, 1), item(PRICES.monthly, 1)]],
    ["without items", []],
  ])("takes no PC away from a subscription %s", async (_, items) => {
    const codes = await subscribe(3);
    await dropMonthly();
    await change(items);
    expect(await ends(codes)).toEqual([end(37), end(37), end(37)]);
  });

  it("adds the PCs a known price adds beside an unknown one", async () => {
    await subscribe(2);
    await dropMonthly();
    await change([item(NEW, 3), item(PRICES.monthly, 1)]);
    expect(codesIn(mails[1]?.text ?? "")).toHaveLength(1);
  });

  it("removes PCs once the subscription is wholly on a known price", async () => {
    const codes = await subscribe(2);
    await dropMonthly();
    await change([item(NEW, 1)]);
    expect(await ends(codes)).toEqual([end(37), NOW + 1000]);
  });

  it("gives a first payment on an unlisted price nothing, and says so", async () => {
    await dropMonthly();
    subscription = activeSubscription(1);
    expect(await deliver("transaction.completed", payment)).toBe(200);
    expect(mails).toHaveLength(0);
    expect(unlisted()).toEqual([PRICES.monthly]);
  });

  it.each([
    ["subscription", "monthly", payment],
    ["one-off purchase", "perpetual", perpetual()],
  ])("mails a first %s once its ID is added and the payment is replayed", async (_, plan, paid) => {
    await relist({ ...PRICES, [plan]: NEW });
    subscription = activeSubscription(1);
    await deliver("transaction.completed", paid);
    expect(mails).toHaveLength(0);
    await relist(PRICES);
    expect(await deliver("transaction.completed", paid)).toBe(200);
    expect(codesIn(mails[0]?.text ?? "")).toHaveLength(1);
  });

  it("is unmoved by repeats and by a state older than the one it has", async () => {
    const codes = await subscribe(3);
    await dropMonthly();
    await change([item(PRICES.monthly, 3)], 2000);
    await change([item(PRICES.monthly, 3)], 2000);
    await change([item(NEW, 1)], 1000);
    expect(await ends(codes)).toEqual([end(37), end(37), end(37)]);
  });

  it("still mails a one-off purchase whose first mail failed", async () => {
    mailFails = true;
    expect(await deliver("transaction.completed", perpetual(2))).toBe(500);
    mailFails = false;
    await relist({ ...PRICES, perpetual: NEW });
    expect(await deliver("transaction.completed", perpetual(2))).toBe(200);
    expect(codesIn(mails[0]?.text ?? "")).toHaveLength(2);
  });

  it("takes no code back when a one-off payment is repeated and only partly known", async () => {
    await relist({ ...PRICES, perpetual: [PRICES.perpetual, NEW] });
    const both = { ...perpetual(), items: [item(PRICES.perpetual, 2), item(NEW, 1)] };
    await deliver("transaction.completed", both);
    const codes = codesIn(mails[0]?.text ?? "");
    await relist({ ...PRICES, perpetual: NEW });
    await deliver("transaction.completed", both);
    expect(await ends(codes)).toEqual([null, null, null]);
  });

  it("does not stop a one-off purchase being mailed again or refunded", async () => {
    await deliver("transaction.completed", perpetual(2));
    const codes = codesIn(mails[0]?.text ?? "");
    await relist({ ...PRICES, perpetual: NEW });
    expect((await admin("/v1/admin/purchase/resend", { purchaseId: TXN })).status).toBe(200);
    expect(mails[1]?.text).toBe(mails[0]?.text);
    await deliver("adjustment.updated", refund, at(DAY));
    expect(await ends(codes)).toEqual([end(1), end(1)]);
  });
});
