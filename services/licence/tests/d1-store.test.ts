import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { D1Store, type D1Like, type D1Statement } from "../src/d1-store";
import worker, { httpMailer } from "../src/worker";

function createSqliteD1(): { db: DatabaseSync; d1: D1Like } {
  const db = new DatabaseSync(":memory:");
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  db.exec(read("schema.sql"));
  for (const name of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    db.exec(read(`migrations/${name}`));
  }

  const resolveQuery = (sql: string, params: unknown[]) => {
    const indexed = [...sql.matchAll(/\?(\d+)/g)];
    if (indexed.length === 0) return { sql, args: params };
    return {
      sql: sql.replace(/\?(\d+)/g, "?"),
      args: indexed.map((m) => params[Number(m[1]) - 1]),
    };
  };

  const wrap = (sql: string, params: unknown[] = []): D1Statement => ({
    bind(...values: unknown[]) {
      return wrap(sql, values);
    },
    async first<T>() {
      const q = resolveQuery(sql, params);
      const stmt = db.prepare(q.sql);
      const row = stmt.get(...(q.args as never[])) as T | undefined;
      return row ?? null;
    },
    async all<T>() {
      const q = resolveQuery(sql, params);
      const stmt = db.prepare(q.sql);
      const results = stmt.all(...(q.args as never[])) as T[];
      return { results };
    },
    async run() {
      const q = resolveQuery(sql, params);
      const stmt = db.prepare(q.sql);
      return stmt.run(...(q.args as never[]));
    },
  });

  const d1: D1Like = {
    prepare: (sql) => wrap(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        for (const s of statements) await s.run();
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };

  return { db, d1 };
}

describe("D1Store against SQLite schema", () => {
  const dbs: DatabaseSync[] = [];
  afterEach(() => {
    while (dbs.length) dbs.pop()?.close();
    vi.restoreAllMocks();
  });

  function setup() {
    const { db, d1 } = createSqliteD1();
    dbs.push(db);
    return { db, d1, store: new D1Store(d1) };
  }

  it("creates a trial atomically, rejects duplicate identity claims, and tracks usage monotonically", async () => {
    const { store } = setup();
    const record = {
      licenceId: "lic-1",
      kind: "trial" as const,
      emailHash: "email-h1",
      machineHash: "machine-h1",
      issuedAt: 1_000,
      startsAt: 1_000,
      expiresAt: 10_000,
      updatesUntil: null,
      redeemCodeHash: null,
    };

    expect(await store.createTrial(record, "tester@example.com")).toBe("created");
    expect(await store.createTrial({ ...record, licenceId: "lic-2" }, "tester@example.com")).toBe(
      "conflict",
    );

    expect(await store.getLicence("lic-1")).toEqual(record);
    expect(await store.getLicence("missing")).toBeNull();
    expect(await store.findByIdentity("email-h1", "other")).toHaveLength(1);

    expect((await store.raiseUsage("lic-1", 500)).usedMs).toBe(500);
    expect((await store.raiseUsage("lic-1", 200)).usedMs).toBe(500);
    expect((await store.raiseUsage("lic-1", 900)).usedMs).toBe(900);
    await expect(store.ping()).resolves.toBeUndefined();
  });

  it("binds redeem codes once to a machine and refuses a second machine", async () => {
    const { store } = setup();
    await store.saveLicence({
      licenceId: "lic-full",
      kind: "full",
      emailHash: null,
      machineHash: null,
      issuedAt: 1_000,
      startsAt: 1_000,
      expiresAt: null,
      updatesUntil: 50_000,
      redeemCodeHash: "code-hash-1",
    });

    const bound = await store.bindRedeemCode("code-hash-1", "machine-a", 1);
    expect(bound?.machineHash).toBe("machine-a");
    // Rebinding the same machine is idempotent.
    expect((await store.bindRedeemCode("code-hash-1", "machine-a", 2))?.licenceId).toBe("lic-full");
    // Different machine is refused.
    expect(await store.bindRedeemCode("code-hash-1", "machine-b", 3)).toBeNull();
  });

  it("counts a trial that is started again from the hours used by then", async () => {
    const { store } = setup();
    const id = "L".repeat(22);
    const save = (kind: "full" | "trial") =>
      store.saveLicence({
        licenceId: id,
        kind,
        emailHash: null,
        machineHash: "a".repeat(64),
        issuedAt: 1,
        startsAt: 1,
        expiresAt: null,
        updatesUntil: null,
        redeemCodeHash: null,
      });
    await save("full");
    expect(await store.getUsage(id)).toEqual({ usedMs: 0, beforeTrialMs: 0 });
    await save("trial");
    expect(await store.getUsage(id)).toEqual({ usedMs: 0, beforeTrialMs: null });
    expect(await store.raiseUsage(id, 0)).toEqual({ usedMs: 0, beforeTrialMs: 0 });
    expect(await store.raiseUsage(id, 70)).toEqual({ usedMs: 70, beforeTrialMs: 0 });
    await save("trial");
    expect(await store.raiseUsage(id, 60)).toEqual({ usedMs: 70, beforeTrialMs: 0 });
    await save("full");
    await save("trial");
    expect(await store.raiseUsage(id, 75)).toEqual({ usedMs: 75, beforeTrialMs: 75 });
    expect(await store.raiseUsage(id, 90)).toEqual({ usedMs: 90, beforeTrialMs: 75 });
  });

  it("saves every date of a licence that becomes a trial", async () => {
    const { store } = setup();
    const licence = {
      licenceId: "L".repeat(22),
      kind: "full" as const,
      emailHash: null,
      machineHash: "a".repeat(64),
      issuedAt: 1,
      startsAt: 1,
      expiresAt: null,
      updatesUntil: null,
      redeemCodeHash: null,
    };
    const trial = { ...licence, kind: "trial" as const, startsAt: 50, expiresAt: 90 };
    await store.saveLicence(licence);
    await store.saveLicence(trial);
    expect(await store.getLicence(licence.licenceId)).toMatchObject(trial);
    await store.saveLicence(licence);
    await store.saveLicenceWithAudit(trial, {
      at: 50,
      action: "/v1/admin/convert",
      scope: "mint",
      client: "127.0.0.1",
      detail: null,
    });
    expect(await store.getLicence(licence.licenceId)).toMatchObject(trial);
  });

  it("keeps who claimed a code, who was refused and when, and never lets it be edited", async () => {
    const { db, store } = setup();
    await store.saveLicence({
      licenceId: "lic-1",
      kind: "full",
      emailHash: null,
      machineHash: null,
      issuedAt: 1,
      startsAt: 1,
      expiresAt: null,
      updatesUntil: null,
      redeemCodeHash: "code-1",
    });
    const summary = async () => (await store.listTesters())[0]!.activation;
    expect(await summary()).toEqual({ activatedAt: null, confirmedAt: null, refusals: 0 });

    await store.bindRedeemCode("code-1", "pc-a", 10);
    await store.confirmActivation("lic-1", "pc-a", 11);
    await store.confirmActivation("lic-1", "pc-a", 12);
    await store.bindRedeemCode("code-1", "pc-b", 13);
    await store.bindRedeemCode("code-1", "pc-a", 14);
    await store.bindRedeemCode("no-such-code", "pc-b", 15);

    expect(await store.listLicenceEvents("lic-1")).toEqual([
      { action: "activated_again", machineHash: "pc-a", at: 14 },
      { action: "refused", machineHash: "pc-b", at: 13 },
      { action: "confirmed", machineHash: "pc-a", at: 11 },
      { action: "activated", machineHash: "pc-a", at: 10 },
    ]);
    expect(await summary()).toEqual({ activatedAt: 10, confirmedAt: 11, refusals: 1 });
    expect(() => db.exec("UPDATE licence_event SET at = 0")).toThrow("append only");
    expect(() => db.exec("DELETE FROM licence_event")).toThrow("append only");
  });

  it("is not healthy while a migration is missing", async () => {
    const { db, store } = setup();
    await expect(store.ping()).resolves.toBeUndefined();
    db.exec("DROP TABLE licence_event");
    await expect(store.ping()).rejects.toThrow("licence_event");
  });

  it.each(["trial_claim", "admin_event"])("is not healthy without %s", async (table) => {
    const { db, store } = setup();
    db.exec(`DROP TABLE ${table}`);
    await expect(store.ping()).rejects.toThrow(table);
  });

  it("keeps the newer state of a purchase when an older one arrives late", async () => {
    const { store } = setup();
    const newer = {
      sourceId: "sub_1",
      kind: "subscription" as const,
      customerId: "ctm_1",
      quantity: 3,
      expiresAt: 9_000,
      stateAt: 2_000,
    };
    const seats = [0, 1, 2].map((n) => ({ licenceId: `seat-${n}`, redeemCodeHash: `hash-${n}` }));
    await store.applyPurchase(newer, seats, false);
    await store.applyPurchase(
      { ...newer, quantity: 1, expiresAt: 5_000, stateAt: 1_000 },
      seats.slice(0, 1),
      false,
    );
    expect(await store.getPurchase("sub_1")).toMatchObject({ quantity: 3, expiresAt: 9_000 });
    expect((await store.getLicence("seat-2"))?.expiresAt).toBe(9_000);
  });

  it("does not activate a code when its history cannot be written", async () => {
    const { db, store } = setup();
    await store.saveLicence({
      licenceId: "lic-1",
      kind: "full",
      emailHash: null,
      machineHash: null,
      issuedAt: 1,
      startsAt: 1,
      expiresAt: null,
      updatesUntil: null,
      redeemCodeHash: "code-1",
    });
    db.exec("DROP TABLE licence_event");
    await expect(store.bindRedeemCode("code-1", "pc-a", 10)).rejects.toThrow();
    expect((await store.getLicence("lic-1"))?.machineHash).toBeNull();
  });

  it("enforces pending code attempt lockout, counts rate hits, stores feedback/consents, and prunes", async () => {
    const { store } = setup();
    expect(
      await store.issueCode(
        "k1",
        { codeHash: "h1", email: "a@example.com", expiresAt: 5_000 },
        1_000,
        2,
      ),
    ).toBe(true);
    expect((await store.consumeCodeAttempt("k1"))?.attempts).toBe(1);
    expect((await store.consumeCodeAttempt("k1"))?.attempts).toBe(2);
    // Locked out while unexpired and attempts >= maxAttempts
    expect(
      await store.issueCode(
        "k1",
        { codeHash: "h2", email: "a@example.com", expiresAt: 6_000 },
        2_000,
        2,
      ),
    ).toBe(false);
    // Once expired, re-issue resets attempts
    expect(
      await store.issueCode(
        "k1",
        { codeHash: "h3", email: "a@example.com", expiresAt: 9_000 },
        6_000,
        2,
      ),
    ).toBe(true);

    expect(await store.peekHits("b1", 100)).toBe(0);
    expect(await store.countHit("b1", 100)).toBe(1);
    expect(await store.countHit("b1", 100)).toBe(2);
    expect(await store.peekHits("b1", 100)).toBe(2);

    await store.createTrial(
      {
        licenceId: "lic-t",
        kind: "trial",
        emailHash: "eh-t",
        machineHash: "mh-t",
        issuedAt: 2_000,
        startsAt: 2_000,
        expiresAt: 8_000,
        updatesUntil: null,
        redeemCodeHash: null,
      },
      "t@example.com",
    );
    await store.addFeedback({ licenceId: "lic-t", appVersion: "1.0.0", body: "Great", at: 2_500 });
    await store.addConsent({
      licenceId: "lic-t",
      kind: "testimonial",
      granted: true,
      quote: "Works well",
      displayName: "Ada",
      at: 2_600,
    });
    await store.addAdminEvent({
      at: 2_700,
      action: "issue",
      scope: "write",
      client: "test",
      detail: null,
    });

    const testers = await store.listTesters();
    expect(testers).toHaveLength(1);
    expect(testers[0].feedbackCount).toBe(1);
    expect(testers[0].consents).toHaveLength(1);
    expect(await store.listFeedback("lic-t")).toHaveLength(1);

    await store.prune(10_000);
    expect(await store.peekHits("b1", 100)).toBe(0);
    expect(await store.consumeCodeAttempt("k1")).toBeNull();
  });

  it("enforces https in httpMailer and prunes via worker.scheduled", async () => {
    const { d1 } = setup();
    expect(() =>
      httpMailer({
        DB: d1,
        SIGNING_KEY_PKCS8: "none",
        SIGNING_KID: "k1",
        ADMIN_TOKEN: "none",
        MAIL_API_KEY: "none",
        MAIL_FROM: "no-reply@example.com",
        MAIL_ENDPOINT: "http://insecure.example.com/send",
      }),
    ).toThrow(/https/);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("ok", { status: 200 }))
      .mockResolvedValueOnce(new Response("fail", { status: 502 }));

    const mailer = httpMailer({
      DB: d1,
      SIGNING_KEY_PKCS8: "none",
      SIGNING_KID: "k1",
      ADMIN_TOKEN: "none",
      MAIL_API_KEY: "placeholder",
      MAIL_FROM: "no-reply@example.com",
      MAIL_ENDPOINT: "https://mail.example.com/send",
    });
    await expect(mailer.sendCode("u@example.com", "123456")).resolves.toBeUndefined();
    await expect(mailer.sendCode("u@example.com", "123456")).rejects.toThrow("mail 502");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    await expect(
      worker.scheduled(
        {},
        {
          DB: d1,
          SIGNING_KEY_PKCS8: "none",
          SIGNING_KID: "k1",
          ADMIN_TOKEN: "none",
          MAIL_API_KEY: "none",
          MAIL_FROM: "no-reply@example.com",
        },
      ),
    ).resolves.toBeUndefined();
  });
});
