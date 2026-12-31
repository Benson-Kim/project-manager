import { latestConsents } from "./memory-store";
import type {
  AdminEvent,
  ConsentKind,
  ConsentRecord,
  FeedbackRecord,
  LicenceAction,
  LicenceEvent,
  LicenceKind,
  LicenceRecord,
  LicenceUsage,
  LicenceStore,
  PendingCode,
  PurchaseKind,
  PurchaseRecord,
  PurchaseSeat,
  PurchaseStore,
  TesterSummary,
} from "./ports";

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

interface LicenceRow {
  licence_id: string;
  kind: LicenceKind;
  email_hash: string | null;
  machine_hash: string | null;
  issued_at: number;
  starts_at: number;
  expires_at: number | null;
  updates_until: number | null;
  redeem_code_hash: string | null;
}

interface ConsentRow {
  licence_id: string;
  kind: ConsentKind;
  granted: number;
  quote: string;
  display_name: string | null;
  at: number;
}

const LICENCE_COLUMNS =
  "licence_id, kind, email_hash, machine_hash, issued_at, starts_at, expires_at, updates_until, redeem_code_hash";

const SAVE_LICENCE = `INSERT INTO licence (${LICENCE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (licence_id) DO UPDATE SET kind = excluded.kind, machine_hash = excluded.machine_hash,
    starts_at = excluded.starts_at, expires_at = excluded.expires_at, updates_until = excluded.updates_until,
    used_before_trial_ms = CASE WHEN excluded.kind = 'trial' AND kind <> 'trial' THEN NULL
      ELSE used_before_trial_ms END`;

interface UsageRow {
  used_ms: number;
  used_before_trial_ms: number | null;
}

const toUsage = (r: UsageRow | null): LicenceUsage => ({
  usedMs: r?.used_ms ?? 0,
  beforeTrialMs: r ? r.used_before_trial_ms : 0,
});

const toLicence = (r: LicenceRow): LicenceRecord => ({
  licenceId: r.licence_id,
  kind: r.kind,
  emailHash: r.email_hash,
  machineHash: r.machine_hash,
  issuedAt: r.issued_at,
  startsAt: r.starts_at,
  expiresAt: r.expires_at,
  updatesUntil: r.updates_until,
  redeemCodeHash: r.redeem_code_hash,
});

const toConsent = (r: ConsentRow): ConsentRecord => ({
  licenceId: r.licence_id,
  kind: r.kind,
  granted: r.granted === 1,
  quote: r.quote,
  displayName: r.display_name,
  at: r.at,
});

export class D1Store implements LicenceStore, PurchaseStore {
  constructor(private readonly db: D1Like) {}

  async findByIdentity(emailHash: string, machineHash: string): Promise<LicenceRecord[]> {
    const { results } = await this.db
      .prepare(`SELECT ${LICENCE_COLUMNS} FROM licence WHERE email_hash = ? OR machine_hash = ?`)
      .bind(emailHash, machineHash)
      .all<LicenceRow>();
    return results.map(toLicence);
  }

  async getLicence(licenceId: string): Promise<LicenceRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${LICENCE_COLUMNS} FROM licence WHERE licence_id = ?`)
      .bind(licenceId)
      .first<LicenceRow>();
    return row ? toLicence(row) : null;
  }

  async purchaseOf(licenceId: string): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT source_id FROM licence WHERE licence_id = ?")
      .bind(licenceId)
      .first<{ source_id: string | null }>();
    return row?.source_id ?? null;
  }

  async bindRedeemCode(
    codeHash: string,
    machineHash: string,
    at: number,
  ): Promise<LicenceRecord | null> {
    await this.db.batch([
      // First, while the row still shows who held the code before this attempt.
      this.db
        .prepare(
          `INSERT INTO licence_event (licence_id, action, machine_hash, at)
           SELECT licence_id,
             CASE WHEN machine_hash IS NULL THEN 'activated'
                  WHEN machine_hash = ? THEN 'activated_again'
                  ELSE 'refused' END,
             ?, ?
           FROM licence WHERE redeem_code_hash = ?`,
        )
        .bind(machineHash, machineHash, at, codeHash),
      this.db
        .prepare(
          `UPDATE licence SET machine_hash = ?
           WHERE redeem_code_hash = ? AND machine_hash IS NULL`,
        )
        .bind(machineHash, codeHash),
    ]);
    const row = await this.db
      .prepare(
        `SELECT ${LICENCE_COLUMNS} FROM licence WHERE redeem_code_hash = ? AND machine_hash = ?`,
      )
      .bind(codeHash, machineHash)
      .first<LicenceRow>();
    return row ? toLicence(row) : null;
  }

  async confirmActivation(licenceId: string, machineHash: string, at: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO licence_event (licence_id, action, machine_hash, at)
         VALUES (?, 'confirmed', ?, ?) ON CONFLICT DO NOTHING`,
      )
      .bind(licenceId, machineHash, at)
      .run();
  }

  async listLicenceEvents(licenceId: string): Promise<LicenceEvent[]> {
    const { results } = await this.db
      .prepare(
        `SELECT action, machine_hash, at FROM licence_event
         WHERE licence_id = ? ORDER BY id DESC LIMIT 500`,
      )
      .bind(licenceId)
      .all<{ action: LicenceAction; machine_hash: string; at: number }>();
    return results.map((r) => ({ action: r.action, machineHash: r.machine_hash, at: r.at }));
  }

  async saveLicence(r: LicenceRecord): Promise<void> {
    await this.db
      .prepare(SAVE_LICENCE)
      .bind(
        r.licenceId,
        r.kind,
        r.emailHash,
        r.machineHash,
        r.issuedAt,
        r.startsAt,
        r.expiresAt,
        r.updatesUntil,
        r.redeemCodeHash,
      )
      .run();
  }

  async saveLicenceWithAudit(r: LicenceRecord, e: AdminEvent): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(SAVE_LICENCE)
        .bind(
          r.licenceId,
          r.kind,
          r.emailHash,
          r.machineHash,
          r.issuedAt,
          r.startsAt,
          r.expiresAt,
          r.updatesUntil,
          r.redeemCodeHash,
        ),
      this.db
        .prepare(
          "INSERT INTO admin_event (at, action, scope, client, detail) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(e.at, e.action, e.scope, e.client, e.detail),
    ]);
  }

  async getUsage(licenceId: string): Promise<LicenceUsage> {
    return toUsage(
      await this.db
        .prepare("SELECT used_ms, used_before_trial_ms FROM licence WHERE licence_id = ?")
        .bind(licenceId)
        .first<UsageRow>(),
    );
  }

  async raiseUsage(licenceId: string, usedMs: number): Promise<LicenceUsage> {
    return toUsage(
      await this.db
        .prepare(
          `UPDATE licence SET used_ms = MAX(used_ms, ?),
             used_before_trial_ms = COALESCE(used_before_trial_ms, MAX(used_ms, ?))
           WHERE licence_id = ? RETURNING used_ms, used_before_trial_ms`,
        )
        .bind(usedMs, usedMs, licenceId)
        .first<UsageRow>(),
    );
  }

  async createTrial(r: LicenceRecord, email: string): Promise<"created" | "conflict"> {
    try {
      await this.db.batch([
        this.db
          .prepare(
            "INSERT INTO trial_claim (email_hash, machine_hash, licence_id, claimed_at) VALUES (?, ?, ?, ?)",
          )
          .bind(r.emailHash, r.machineHash, r.licenceId, r.issuedAt),
        this.db
          .prepare(`INSERT INTO licence (${LICENCE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(
            r.licenceId,
            r.kind,
            r.emailHash,
            r.machineHash,
            r.issuedAt,
            r.startsAt,
            r.expiresAt,
            r.updatesUntil,
            r.redeemCodeHash,
          ),
        this.db
          .prepare(
            "INSERT INTO tester (email_hash, email, first_seen) VALUES (?, ?, ?) ON CONFLICT (email_hash) DO NOTHING",
          )
          .bind(r.emailHash, email, r.issuedAt),
      ]);
      return "created";
    } catch (error) {
      if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) return "conflict";
      throw error;
    }
  }

  async isCodeLocked(key: string, now: number, maxAttempts: number): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT expires_at, attempts FROM pending_code WHERE code_key = ?")
      .bind(key)
      .first<{ expires_at: number; attempts: number }>();
    return row !== null && row.expires_at > now && row.attempts >= maxAttempts;
  }

  async issueCode(
    key: string,
    code: Omit<PendingCode, "attempts">,
    now: number,
    maxAttempts: number,
  ): Promise<boolean> {
    const row = await this.db
      .prepare(
        `INSERT INTO pending_code (code_key, code_hash, email, expires_at, attempts) VALUES (?, ?, ?, ?, 0)
         ON CONFLICT (code_key) DO UPDATE SET code_hash = excluded.code_hash, email = excluded.email,
           expires_at = excluded.expires_at,
           attempts = CASE WHEN pending_code.expires_at > ? THEN pending_code.attempts ELSE 0 END
         WHERE NOT (pending_code.expires_at > ? AND pending_code.attempts >= ?)
         RETURNING attempts`,
      )
      .bind(key, code.codeHash, code.email, code.expiresAt, now, now, maxAttempts)
      .first<{ attempts: number }>();
    return row !== null;
  }

  async consumeCodeAttempt(key: string): Promise<PendingCode | null> {
    const row = await this.db
      .prepare(
        `UPDATE pending_code SET attempts = attempts + 1 WHERE code_key = ?
         RETURNING code_hash, email, expires_at, attempts`,
      )
      .bind(key)
      .first<{ code_hash: string; email: string; expires_at: number; attempts: number }>();
    return row
      ? {
          codeHash: row.code_hash,
          email: row.email,
          expiresAt: row.expires_at,
          attempts: row.attempts,
        }
      : null;
  }

  async peekHits(bucket: string, windowStart: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT hits FROM rate_hit WHERE bucket = ? AND window_start = ?")
      .bind(bucket, windowStart)
      .first<{ hits: number }>();
    return row?.hits ?? 0;
  }

  async addAdminEvent(e: AdminEvent): Promise<void> {
    await this.db
      .prepare("INSERT INTO admin_event (at, action, scope, client, detail) VALUES (?, ?, ?, ?, ?)")
      .bind(e.at, e.action, e.scope, e.client, e.detail)
      .run();
  }

  async countHit(bucket: string, windowStart: number): Promise<number> {
    const row = await this.db
      .prepare(
        `INSERT INTO rate_hit (bucket, window_start, hits) VALUES (?, ?, 1)
         ON CONFLICT (bucket, window_start) DO UPDATE SET hits = hits + 1 RETURNING hits`,
      )
      .bind(bucket, windowStart)
      .first<{ hits: number }>();
    return row?.hits ?? Number.MAX_SAFE_INTEGER;
  }

  async addFeedback(r: FeedbackRecord): Promise<void> {
    await this.db
      .prepare("INSERT INTO feedback (licence_id, app_version, body, at) VALUES (?, ?, ?, ?)")
      .bind(r.licenceId, r.appVersion, r.body, r.at)
      .run();
  }

  async addConsent(r: ConsentRecord): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO consent (licence_id, kind, granted, quote, display_name, at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(r.licenceId, r.kind, r.granted ? 1 : 0, r.quote, r.displayName, r.at)
      .run();
  }

  async listTesters(): Promise<TesterSummary[]> {
    const [licences, consents] = await Promise.all([
      this.db
        .prepare(
          `SELECT l.licence_id, l.kind, l.email_hash, l.machine_hash, l.issued_at, l.starts_at, l.expires_at,
             l.updates_until, l.redeem_code_hash, l.source_id, t.email,
             (SELECT MIN(e.at) FROM licence_event e WHERE e.licence_id = l.licence_id AND e.action = 'activated') AS activated_at,
             (SELECT MIN(e.at) FROM licence_event e WHERE e.licence_id = l.licence_id AND e.action = 'confirmed') AS confirmed_at,
             (SELECT COUNT(*) FROM licence_event e WHERE e.licence_id = l.licence_id AND e.action = 'refused') AS refusals,
             (SELECT COUNT(*) FROM feedback f WHERE f.licence_id = l.licence_id) AS feedback_count
           FROM licence l LEFT JOIN tester t ON t.email_hash = l.email_hash
           ORDER BY l.issued_at DESC LIMIT 1000`,
        )
        .all<
          LicenceRow & {
            email: string | null;
            feedback_count: number;
            source_id: string | null;
            activated_at: number | null;
            confirmed_at: number | null;
            refusals: number;
          }
        >(),
      this.db
        .prepare(
          `SELECT licence_id, kind, granted, quote, display_name, at FROM consent
           WHERE id IN (
             SELECT MAX(id) FROM consent
             WHERE licence_id IN (SELECT licence_id FROM licence ORDER BY issued_at DESC LIMIT 1000)
             GROUP BY licence_id, kind
           )
           ORDER BY id DESC LIMIT 2000`,
        )
        .all<ConsentRow>(),
    ]);
    const current = latestConsents(consents.results.map(toConsent));
    return licences.results.map((row) => ({
      licence: toLicence(row),
      activation: {
        activatedAt: row.activated_at,
        confirmedAt: row.confirmed_at,
        refusals: row.refusals,
      },
      purchaseId: row.source_id,
      email: row.email,
      feedbackCount: row.feedback_count,
      consents: current.filter((c) => c.licenceId === row.licence_id),
    }));
  }

  async listFeedback(licenceId: string): Promise<FeedbackRecord[]> {
    const { results } = await this.db
      .prepare(
        "SELECT licence_id, app_version, body, at FROM feedback WHERE licence_id = ? ORDER BY at DESC LIMIT 500",
      )
      .bind(licenceId)
      .all<{ licence_id: string; app_version: string; body: string; at: number }>();
    return results.map((r) => ({
      licenceId: r.licence_id,
      appVersion: r.app_version,
      body: r.body,
      at: r.at,
    }));
  }

  async applyPurchase(p: PurchaseRecord, seats: PurchaseSeat[], keepSeats: boolean): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO purchase (source_id, kind, customer_id, quantity, expires_at, state_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (source_id) DO UPDATE SET
             quantity = CASE WHEN ? THEN MAX(purchase.quantity, excluded.quantity)
               ELSE excluded.quantity END,
             expires_at = excluded.expires_at, state_at = excluded.state_at
           WHERE excluded.state_at >= purchase.state_at`,
        )
        .bind(
          p.sourceId,
          p.kind,
          p.customerId,
          p.quantity,
          p.expiresAt,
          p.stateAt,
          keepSeats ? 1 : 0,
        ),
      ...seats.map((seat, index) =>
        this.db
          .prepare(
            `INSERT INTO licence (licence_id, kind, issued_at, starts_at, redeem_code_hash, source_id, seat)
             SELECT ?, 'full', state_at, state_at, ?, source_id, ? FROM purchase
             WHERE source_id = ? AND ? < quantity
             ON CONFLICT DO NOTHING`,
          )
          .bind(seat.licenceId, seat.redeemCodeHash, index, p.sourceId, index),
      ),
      this.db
        .prepare(
          `UPDATE licence SET expires_at = (
             SELECT CASE WHEN licence.seat < p.quantity THEN p.expires_at ELSE p.state_at END
             FROM purchase p WHERE p.source_id = licence.source_id
           ) WHERE source_id = ?`,
        )
        .bind(p.sourceId),
    ]);
  }

  async getPurchase(sourceId: string) {
    const row = await this.db
      .prepare(
        `SELECT source_id, kind, customer_id, quantity, expires_at, state_at, mailed_quantity
         FROM purchase WHERE source_id = ?`,
      )
      .bind(sourceId)
      .first<{
        source_id: string;
        kind: PurchaseKind;
        customer_id: string;
        quantity: number;
        expires_at: number | null;
        state_at: number;
        mailed_quantity: number;
      }>();
    return row
      ? {
          sourceId: row.source_id,
          kind: row.kind,
          customerId: row.customer_id,
          quantity: row.quantity,
          expiresAt: row.expires_at,
          stateAt: row.state_at,
          mailedQuantity: row.mailed_quantity,
        }
      : null;
  }

  async markMailed(sourceId: string, quantity: number): Promise<void> {
    await this.db
      .prepare("UPDATE purchase SET mailed_quantity = MAX(mailed_quantity, ?) WHERE source_id = ?")
      .bind(quantity, sourceId)
      .run();
  }

  async prune(before: number): Promise<void> {
    await this.db.prepare("DELETE FROM rate_hit WHERE window_start < ?").bind(before).run();
    await this.db.prepare("DELETE FROM pending_code WHERE expires_at < ?").bind(before).run();
  }

  /**
   * Names what each migration added, so a database that missed one is not reported healthy. One
   * `LIMIT 0` query per table reads no rows, however large the tables grow.
   */
  async ping(): Promise<void> {
    await this.db.batch(
      [
        "SELECT claimed_at FROM trial_claim LIMIT 0",
        "SELECT detail FROM admin_event LIMIT 0",
        "SELECT used_ms, source_id, used_before_trial_ms FROM licence LIMIT 0",
        "SELECT mailed_quantity FROM purchase LIMIT 0",
        "SELECT action FROM licence_event LIMIT 0",
      ].map((query) => this.db.prepare(query)),
    );
  }
}
