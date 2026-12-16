import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { D1Store, type D1Like, type D1Statement } from "../src/d1-store";
import worker, { httpMailer } from "../src/worker";

function createSqliteD1(): { db: DatabaseSync; d1: D1Like } {
  const db = new DatabaseSync(":memory:");
  const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  const m1 = readFileSync(
    new URL("../migrations/0001_trial_claim_and_admin_event.sql", import.meta.url),
    "utf8",
  );
  const m2 = readFileSync(
    new URL("../migrations/0002_licence_used_ms.sql", import.meta.url),
    "utf8",
  );
  db.exec(schema);
  db.exec(m1);
  db.exec(m2);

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

    expect(await store.raiseUsage("lic-1", 500)).toBe(500);
    expect(await store.raiseUsage("lic-1", 200)).toBe(500);
    expect(await store.raiseUsage("lic-1", 900)).toBe(900);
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

    const bound = await store.bindRedeemCode("code-hash-1", "machine-a");
    expect(bound?.machineHash).toBe("machine-a");
    // Rebinding the same machine is idempotent.
    expect((await store.bindRedeemCode("code-hash-1", "machine-a"))?.licenceId).toBe("lic-full");
    // Different machine is refused.
    expect(await store.bindRedeemCode("code-hash-1", "machine-b")).toBeNull();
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
