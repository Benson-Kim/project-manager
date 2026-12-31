import {
  hmacSha256Base64Url,
  randomDigits,
  randomToken,
  sameSecret,
  sha256Hex,
  signDocument,
  type SignedDocument,
  type Signer,
} from "./crypto";
import type {
  AdminEvent,
  Clock,
  ConsentKind,
  FeedbackRecord,
  LicenceEvent,
  LicenceKind,
  LicenceRecord,
  LicenceUsage,
  LicenceStore,
  Mailer,
  TesterSummary,
} from "./ports";
import { proofKeys, type ProofKey } from "./proof";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const TRIAL_LENGTH = 14 * DAY;
export const TRIAL_USAGE_LIMIT = 112 * HOUR;
/** Far above any real count, which grows each time a trial is started again on the same licence. */
export const MAX_REPORTED_USE = 3650 * DAY;

/** How long a trial lasts by the calendar, and how much use it allows. */
export interface TrialTerms {
  lengthMs: number;
  usageLimitMs: number;
}

export const DEFAULT_TRIAL: TrialTerms = Object.freeze({
  lengthMs: TRIAL_LENGTH,
  usageLimitMs: TRIAL_USAGE_LIMIT,
});
export const FREE_UPDATES = 365 * DAY;
export const CODE_LIFETIME = 10 * MINUTE;
export const CODE_ATTEMPTS = 5;

const LIMITS = {
  startPerEmail: { max: 5, window: HOUR },
  startPerEmailGlobal: { max: 10, window: HOUR },
  startPerMachine: { max: 5, window: HOUR },
  startPerClient: { max: 20, window: HOUR },
  adminFailure: { max: 10, window: HOUR },
  verify: { max: 10, window: HOUR },
  verifyPerClient: { max: 30, window: HOUR },
  checkin: { max: 120, window: HOUR },
  checkinPerClient: { max: 300, window: HOUR },
  redeem: { max: 10, window: HOUR },
  redeemPerClient: { max: 20, window: HOUR },
  feedback: { max: 30, window: DAY },
  feedbackPerClient: { max: 60, window: DAY },
} as const;

export type ServiceError =
  | "invalid_code"
  | "trial_used"
  | "rate_limited"
  | "unknown_licence"
  | "not_found"
  | "not_convertible"
  | "mail_unavailable";

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: ServiceError };

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });
const fail = <T>(error: ServiceError): Outcome<T> => ({ ok: false, error });

export interface ServiceDeps {
  store: LicenceStore;
  mailer: Mailer;
  clock: Clock;
  signer: Signer;
  mailTimeoutMs?: number;
  /** Left out, a trial is 14 days and 112 hours of use. */
  trial?: TrialTerms;
  /** Left out, proof keys come from the signer and end when it is changed. */
  proofKeys?: [ProofKey, ...ProofKey[]];
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashEmail(email: string): Promise<string> {
  return sha256Hex(`modulus-email:${normaliseEmail(email)}`);
}

export class LicenceService {
  private readonly proofKeys: [ProofKey, ...ProofKey[]];

  constructor(private readonly deps: ServiceDeps) {
    this.proofKeys = deps.proofKeys ?? proofKeys(deps.signer);
  }

  get trial(): TrialTerms {
    return this.deps.trial ?? DEFAULT_TRIAL;
  }

  async startTrial(
    email: string,
    machineHash: string,
    client: string | null = null,
  ): Promise<Outcome<null>> {
    const { store } = this.deps;
    const emailHash = await hashEmail(email);
    const ipKey = client ?? "unknown";
    const allowed =
      (await this.allow(`start:e:${emailHash}:${machineHash}`, LIMITS.startPerEmail)) &&
      (await this.allow(`start:email:${emailHash}`, LIMITS.startPerEmailGlobal)) &&
      (await this.allow(`start:m:${machineHash}`, LIMITS.startPerMachine)) &&
      (await this.allow(`start:ip:${ipKey}`, LIMITS.startPerClient));
    if (!allowed) return fail("rate_limited");
    const code = randomDigits(6);
    const address = normaliseEmail(email);
    const key = codeKey(emailHash, machineHash);
    if (await store.isCodeLocked?.(key, this.now(), CODE_ATTEMPTS)) return ok(null);
    // Send before overwriting any existing pending code so a mailer outage never destroys
    // a verification code the user already received in their inbox.
    try {
      await this.sendWithinLimit(address, code);
    } catch {
      return fail("mail_unavailable");
    }
    await store.issueCode(
      key,
      { codeHash: await sha256Hex(code), email: address, expiresAt: this.now() + CODE_LIFETIME },
      this.now(),
      CODE_ATTEMPTS,
    );
    return ok(null);
  }

  async verifyTrial(
    email: string,
    machineHash: string,
    code: string,
    client: string | null = null,
  ): Promise<Outcome<SignedDocument>> {
    const ipKey = client ?? "unknown";
    if (!(await this.allow(`verify:ip:${ipKey}`, LIMITS.verifyPerClient))) {
      return fail("rate_limited");
    }
    const { store } = this.deps;
    const emailHash = await hashEmail(email);
    const key = codeKey(emailHash, machineHash);
    if (!(await this.allow(`verify:${key}`, LIMITS.verify))) return fail("rate_limited");
    const pending = await store.consumeCodeAttempt(key);
    if (!pending || pending.expiresAt <= this.now() || pending.attempts > CODE_ATTEMPTS) {
      return fail("invalid_code");
    }
    if (!(await sameSecret(await sha256Hex(code), pending.codeHash))) return fail("invalid_code");

    const kindRank: Record<LicenceKind, number> = { trial: 0, free: 1, full: 2 };
    const highestOf = (list: LicenceRecord[]) =>
      list.reduce<LicenceRecord | undefined>(
        (best, item) => (!best || kindRank[item.kind] > kindRank[best.kind] ? item : best),
        undefined,
      );
    const sameIdentity = async () => {
      const known = await store.findByIdentity(emailHash, machineHash);
      const exactMatches = known.filter(
        (l) => l.emailHash === emailHash && l.machineHash === machineHash,
      );
      // A redeemed/admin-issued machine-bound full/free licence (emailHash === null) still
      // covers this machine; a converted trial owned by another email must still block a new trial.
      const unboundPaidOnMachine = known.filter(
        (l) => l.machineHash === machineHash && l.emailHash === null && l.kind !== "trial",
      );
      return {
        same: highestOf([...exactMatches, ...unboundPaidOnMachine]),
        claimed: known.length > 0,
      };
    };
    const existing = await sameIdentity();
    if (existing.same) return ok(await this.signLicence(existing.same));
    if (existing.claimed) return fail("trial_used");

    const now = this.now();
    const record: LicenceRecord = {
      licenceId: randomToken(16),
      kind: "trial",
      emailHash,
      machineHash,
      issuedAt: now,
      startsAt: now,
      expiresAt: now + this.trial.lengthMs,
      updatesUntil: null,
      redeemCodeHash: null,
    };
    if ((await store.createTrial(record, pending.email)) === "created") {
      return ok(await this.signLicence(record));
    }
    const winner = await sameIdentity();
    return winner.same ? ok(await this.signLicence(winner.same)) : fail("trial_used");
  }

  async checkIn(
    licenceId: string,
    machineHash: string,
    nonce: string,
    usedMs = 0,
    proof = "",
    client: string | null = null,
  ): Promise<Outcome<SignedDocument>> {
    const ipKey = client ?? "unknown";
    if (!(await this.allow(`checkin:ip:${ipKey}`, LIMITS.checkinPerClient))) {
      return fail("rate_limited");
    }
    const record = await this.boundLicence(licenceId, machineHash);
    if (!record) return fail("unknown_licence");
    // The proof covers the hours as the PC sent them; only then are they capped at today's limit,
    // so a PC whose licence allowed more (issued before the trial was shortened) can still check in.
    if (
      !(await this.verifyProof(
        record,
        `checkin:${licenceId}:${machineHash}:${nonce}:${usedMs}`,
        proof,
      ))
    ) {
      return fail("unknown_licence");
    }
    if (!(await this.allow(`checkin:${licenceId}:${machineHash}`, LIMITS.checkin))) {
      return fail("rate_limited");
    }
    // The proof is made with a key found only inside the signed licence, so the PC has it saved.
    if (record.redeemCodeHash !== null) {
      await this.deps.store.confirmActivation(licenceId, machineHash, this.now());
    }
    const limit = this.usageLimit(await this.deps.store.getUsage(licenceId));
    const usage = await this.deps.store.raiseUsage(licenceId, Math.min(Math.max(0, usedMs), limit));
    const licence = await this.signLicence(record);
    return ok(
      await signDocument(this.deps.signer, "checkin", {
        v: 1,
        licenceId,
        machineHash,
        nonce,
        serverTime: this.now(),
        usedMs: usage.usedMs,
        licence,
      }),
    );
  }

  async redeem(
    code: string,
    machineHash: string,
    client: string | null = null,
  ): Promise<Outcome<SignedDocument>> {
    const ipKey = client ?? "unknown";
    if (!(await this.allow(`redeem:ip:${ipKey}`, LIMITS.redeemPerClient))) {
      return fail("rate_limited");
    }
    if (!(await this.allow(`redeem:${machineHash}`, LIMITS.redeem))) return fail("rate_limited");
    const bound = await this.deps.store.bindRedeemCode(
      await sha256Hex(code),
      machineHash,
      this.now(),
    );
    return bound ? ok(await this.signLicence(bound)) : fail("invalid_code");
  }

  async recordFeedback(
    licenceId: string,
    machineHash: string,
    body: string,
    appVersion: string,
    proof = "",
    client: string | null = null,
  ): Promise<Outcome<null>> {
    const ipKey = client ?? "unknown";
    if (!(await this.allow(`feedback:ip:${ipKey}`, LIMITS.feedbackPerClient))) {
      return fail("rate_limited");
    }
    const record = await this.boundLicence(licenceId, machineHash);
    if (!record) return fail("unknown_licence");
    if (
      !(await this.verifyProof(
        record,
        `feedback:${licenceId}:${machineHash}:${appVersion}:${body}`,
        proof,
      ))
    ) {
      return fail("unknown_licence");
    }
    if (!(await this.allow(`feedback:${licenceId}:${machineHash}`, LIMITS.feedback))) {
      return fail("rate_limited");
    }
    await this.deps.store.addFeedback({ licenceId, appVersion, body, at: this.now() });
    return ok(null);
  }

  async recordConsent(
    licenceId: string,
    machineHash: string,
    consent: { kind: ConsentKind; granted: boolean; quote: string; displayName: string | null },
    proof = "",
    client: string | null = null,
  ): Promise<Outcome<null>> {
    const ipKey = client ?? "unknown";
    if (!(await this.allow(`feedback:ip:${ipKey}`, LIMITS.feedbackPerClient))) {
      return fail("rate_limited");
    }
    const record = await this.boundLicence(licenceId, machineHash);
    if (!record) return fail("unknown_licence");
    if (
      !(await this.verifyProof(
        record,
        `consent:${licenceId}:${machineHash}:${consent.kind}:${consent.granted}:${consent.quote}:${consent.displayName ?? ""}`,
        proof,
      ))
    ) {
      return fail("unknown_licence");
    }
    if (!(await this.allow(`feedback:${licenceId}:${machineHash}`, LIMITS.feedback))) {
      return fail("rate_limited");
    }
    await this.deps.store.addConsent({ licenceId, ...consent, at: this.now() });
    return ok(null);
  }

  listTesters(): Promise<TesterSummary[]> {
    return this.deps.store.listTesters();
  }

  listLicenceEvents(licenceId: string): Promise<LicenceEvent[]> {
    return this.deps.store.listLicenceEvents(licenceId);
  }

  listFeedback(licenceId: string): Promise<FeedbackRecord[]> {
    return this.deps.store.listFeedback(licenceId);
  }

  checkHealth(): Promise<void> {
    return this.deps.store.ping();
  }

  async convert(
    licenceId: string,
    kind: LicenceKind,
    audit?: Omit<AdminEvent, "at">,
  ): Promise<Outcome<null>> {
    const record = await this.deps.store.getLicence(licenceId);
    if (!record) return fail("not_found");
    // The trial's clock starts now, so a PC must already hold the licence. A dated licence is a
    // subscription or a refund, whose next payment event would overwrite the trial's end.
    if (
      kind === "trial" &&
      (record.kind === "trial" || record.machineHash === null || record.expiresAt !== null)
    ) {
      return fail("not_convertible");
    }
    // A bought licence has no end date either, and would stop working when the trial ran out.
    if (kind === "trial" && (await this.deps.store.purchaseOf(licenceId)) !== null) {
      return fail("not_convertible");
    }
    const now = this.now();
    const terms =
      kind === "trial"
        ? { kind, startsAt: now, expiresAt: now + this.trial.lengthMs, updatesUntil: null }
        : this.perpetual(kind);
    const updated = { ...record, ...terms };
    if (audit && this.deps.store.saveLicenceWithAudit) {
      await this.deps.store.saveLicenceWithAudit(updated, { ...audit, at: this.now() });
    } else {
      await this.deps.store.saveLicence(updated);
      if (audit) await this.deps.store.addAdminEvent({ ...audit, at: this.now() });
    }
    return ok(null);
  }

  async issueRedeemable(
    kind: "free" | "full",
    audit?: Omit<AdminEvent, "at">,
  ): Promise<Outcome<{ licenceId: string; code: string }>> {
    const code = randomToken(16);
    const now = this.now();
    const licenceId = randomToken(16);
    const record: LicenceRecord = {
      licenceId,
      emailHash: null,
      machineHash: null,
      issuedAt: now,
      startsAt: now,
      redeemCodeHash: await sha256Hex(code),
      ...this.perpetual(kind),
    };
    if (audit && this.deps.store.saveLicenceWithAudit) {
      await this.deps.store.saveLicenceWithAudit(record, { ...audit, at: now });
    } else {
      await this.deps.store.saveLicence(record);
      if (audit) await this.deps.store.addAdminEvent({ ...audit, at: now });
    }
    return ok({ licenceId, code });
  }

  private perpetual(kind: "free" | "full") {
    return {
      kind,
      expiresAt: null,
      updatesUntil: kind === "free" ? this.now() + FREE_UPDATES : null,
    };
  }

  private async boundLicence(licenceId: string, machineHash: string) {
    const record = await this.deps.store.getLicence(licenceId);
    return record && record.machineHash === machineHash ? record : null;
  }

  private async verifyProof(
    record: LicenceRecord,
    canonical: string,
    proof: string,
  ): Promise<boolean> {
    if (!proof) return false;
    for (const key of this.proofKeys) {
      const expected = await hmacSha256Base64Url(await key(record), canonical);
      if (await sameSecret(proof, expected)) return true;
    }
    return false;
  }

  private usageLimit({ usedMs, beforeTrialMs }: LicenceUsage): number {
    return (beforeTrialMs ?? usedMs) + this.trial.usageLimitMs;
  }

  private async signLicence(record: LicenceRecord): Promise<SignedDocument> {
    return signDocument(this.deps.signer, "licence", {
      v: 1,
      licenceId: record.licenceId,
      kind: record.kind,
      machineHash: record.machineHash,
      emailHash: record.emailHash,
      issuedAt: record.issuedAt,
      startsAt: record.startsAt,
      expiresAt: record.expiresAt,
      updatesUntil: record.updatesUntil,
      usageLimitMs:
        record.kind === "trial"
          ? this.usageLimit(await this.deps.store.getUsage(record.licenceId))
          : null,
      pop: await this.proofKeys[0](record),
    });
  }

  async adminBlocked(client: string): Promise<boolean> {
    return (
      (await this.deps.store.peekHits(
        `admin-fail:${client}`,
        this.windowStart(LIMITS.adminFailure.window),
      )) >= LIMITS.adminFailure.max
    );
  }

  async noteAdminFailure(client: string): Promise<boolean> {
    const hits = await this.deps.store.countHit(
      `admin-fail:${client}`,
      this.windowStart(LIMITS.adminFailure.window),
    );
    return hits > LIMITS.adminFailure.max;
  }

  recordAdminEvent(event: {
    action: string;
    scope: string;
    client: string;
    detail: string | null;
  }) {
    return this.deps.store.addAdminEvent({ ...event, at: this.now() });
  }

  private async sendWithinLimit(email: string, code: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("mail timeout")), this.deps.mailTimeoutMs ?? 8000);
    });
    try {
      await Promise.race([this.deps.mailer.sendCode(email, code), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private windowStart(window: number) {
    return Math.floor(this.now() / window) * window;
  }

  private async allow(bucket: string, limit: { max: number; window: number }) {
    return (await this.deps.store.countHit(bucket, this.windowStart(limit.window))) <= limit.max;
  }

  private now() {
    return this.deps.clock.now();
  }
}

function codeKey(emailHash: string, machineHash: string) {
  return `${emailHash}:${machineHash}`;
}
