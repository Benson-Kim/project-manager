import type {
  ActivationSummary,
  AdminEvent,
  ConsentRecord,
  FeedbackRecord,
  LicenceEvent,
  LicenceRecord,
  LicenceUsage,
  LicenceStore,
  PendingCode,
  TesterSummary,
} from "./ports";

export function latestConsents(records: ConsentRecord[]): ConsentRecord[] {
  const latest = new Map<string, ConsentRecord>();
  for (const record of records) {
    const key = `${record.licenceId}:${record.kind}`;
    const current = latest.get(key);
    if (!current || record.at >= current.at) latest.set(key, record);
  }
  return [...latest.values()];
}

export class MemoryStore implements LicenceStore {
  private readonly licences = new Map<string, LicenceRecord>();
  private readonly testers = new Map<string, { email: string; at: number }>();
  private readonly codes = new Map<string, PendingCode>();
  private readonly hits = new Map<string, number>();
  private readonly usage = new Map<string, number>();
  private readonly beforeTrial = new Map<string, number | null>();
  private readonly claimedEmails = new Set<string>();
  private readonly claimedMachines = new Set<string>();
  private readonly events: (LicenceEvent & { licenceId: string })[] = [];
  readonly adminEvents: AdminEvent[] = [];
  private readonly feedback: FeedbackRecord[] = [];
  private readonly consents: ConsentRecord[] = [];

  async findByIdentity(emailHash: string, machineHash: string): Promise<LicenceRecord[]> {
    return [...this.licences.values()]
      .filter((l) => l.emailHash === emailHash || l.machineHash === machineHash)
      .map((l) => ({ ...l }));
  }

  async getLicence(licenceId: string): Promise<LicenceRecord | null> {
    const record = this.licences.get(licenceId);
    return record ? { ...record } : null;
  }

  /** Only the D1 store sells. */
  async purchaseOf(): Promise<string | null> {
    return null;
  }

  async bindRedeemCode(
    codeHash: string,
    machineHash: string,
    at: number,
  ): Promise<LicenceRecord | null> {
    const record = [...this.licences.values()].find((l) => l.redeemCodeHash === codeHash);
    if (!record) return null;
    const { licenceId } = record;
    if (record.machineHash !== null && record.machineHash !== machineHash) {
      this.events.push({ licenceId, action: "refused", machineHash, at });
      return null;
    }
    const action = record.machineHash === null ? "activated" : "activated_again";
    this.events.push({ licenceId, action, machineHash, at });
    record.machineHash = machineHash;
    return { ...record };
  }

  async confirmActivation(licenceId: string, machineHash: string, at: number): Promise<void> {
    const known = this.events.some(
      (e) => e.action === "confirmed" && e.licenceId === licenceId && e.machineHash === machineHash,
    );
    if (!known) this.events.push({ licenceId, action: "confirmed", machineHash, at });
  }

  async listLicenceEvents(licenceId: string): Promise<LicenceEvent[]> {
    return this.events
      .filter((e) => e.licenceId === licenceId)
      .map(({ action, machineHash, at }) => ({ action, machineHash, at }))
      .reverse();
  }

  private activation(licenceId: string): ActivationSummary {
    const own = this.events.filter((e) => e.licenceId === licenceId);
    const first = (action: LicenceEvent["action"]) =>
      own.find((e) => e.action === action)?.at ?? null;
    return {
      activatedAt: first("activated"),
      confirmedAt: first("confirmed"),
      refusals: own.filter((e) => e.action === "refused").length,
    };
  }

  async saveLicence(record: LicenceRecord): Promise<void> {
    if (record.kind === "trial" && this.licences.get(record.licenceId)?.kind !== "trial") {
      this.beforeTrial.set(record.licenceId, null);
    }
    this.licences.set(record.licenceId, { ...record });
  }

  async saveLicenceWithAudit(record: LicenceRecord, event: AdminEvent): Promise<void> {
    await this.saveLicence(record);
    this.adminEvents.push({ ...event });
  }

  async getUsage(licenceId: string): Promise<LicenceUsage> {
    const before = this.beforeTrial.get(licenceId);
    return {
      usedMs: this.usage.get(licenceId) ?? 0,
      beforeTrialMs: before === undefined ? 0 : before,
    };
  }

  async raiseUsage(licenceId: string, usedMs: number): Promise<LicenceUsage> {
    const { usedMs: known, beforeTrialMs } = await this.getUsage(licenceId);
    const highest = Math.max(known, usedMs);
    this.usage.set(licenceId, highest);
    this.beforeTrial.set(licenceId, beforeTrialMs ?? highest);
    return this.getUsage(licenceId);
  }

  async createTrial(record: LicenceRecord, email: string): Promise<"created" | "conflict"> {
    const { emailHash, machineHash } = record;
    if (!emailHash || !machineHash) throw new Error("a trial needs an email and a machine");
    if (this.claimedEmails.has(emailHash) || this.claimedMachines.has(machineHash)) {
      return "conflict";
    }
    this.claimedEmails.add(emailHash);
    this.claimedMachines.add(machineHash);
    this.licences.set(record.licenceId, { ...record });
    if (!this.testers.has(emailHash)) {
      this.testers.set(emailHash, { email, at: record.issuedAt });
    }
    return "created";
  }

  async isCodeLocked(key: string, now: number, maxAttempts: number): Promise<boolean> {
    const current = this.codes.get(key);
    return current !== undefined && current.expiresAt > now && current.attempts >= maxAttempts;
  }

  async issueCode(
    key: string,
    code: Omit<PendingCode, "attempts">,
    now: number,
    maxAttempts: number,
  ): Promise<boolean> {
    const current = this.codes.get(key);
    const live = current !== undefined && current.expiresAt > now;
    if (live && current.attempts >= maxAttempts) return false;
    this.codes.set(key, { ...code, attempts: live ? current.attempts : 0 });
    return true;
  }

  async consumeCodeAttempt(key: string): Promise<PendingCode | null> {
    const current = this.codes.get(key);
    if (!current) return null;
    current.attempts += 1;
    return { ...current };
  }

  async countHit(bucket: string, windowStart: number): Promise<number> {
    const key = `${bucket}@${windowStart}`;
    const count = (this.hits.get(key) ?? 0) + 1;
    this.hits.set(key, count);
    return count;
  }

  async peekHits(bucket: string, windowStart: number): Promise<number> {
    return this.hits.get(`${bucket}@${windowStart}`) ?? 0;
  }

  async addAdminEvent(event: AdminEvent): Promise<void> {
    this.adminEvents.push({ ...event });
  }

  async addFeedback(record: FeedbackRecord): Promise<void> {
    this.feedback.push({ ...record });
  }

  async addConsent(record: ConsentRecord): Promise<void> {
    this.consents.push({ ...record });
  }

  async listTesters(): Promise<TesterSummary[]> {
    const current = latestConsents(this.consents);
    return [...this.licences.values()].map((licence) => ({
      licence: { ...licence },
      activation: this.activation(licence.licenceId),
      purchaseId: null,
      email: licence.emailHash ? (this.testers.get(licence.emailHash)?.email ?? null) : null,
      feedbackCount: this.feedback.filter((f) => f.licenceId === licence.licenceId).length,
      consents: current.filter((c) => c.licenceId === licence.licenceId),
    }));
  }

  async listFeedback(licenceId: string): Promise<FeedbackRecord[]> {
    return this.feedback.filter((f) => f.licenceId === licenceId).map((f) => ({ ...f }));
  }

  async ping(): Promise<void> {}
}
