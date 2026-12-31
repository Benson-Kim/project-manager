export type LicenceKind = "trial" | "free" | "full";
export type ConsentKind = "testimonial" | "name";

export interface LicenceRecord {
  licenceId: string;
  kind: LicenceKind;
  emailHash: string | null;
  machineHash: string | null;
  issuedAt: number;
  startsAt: number;
  expiresAt: number | null;
  updatesUntil: number | null;
  redeemCodeHash: string | null;
}

export interface LicenceUsage {
  /** Never goes down, so a PC cannot win hours back. */
  usedMs: number;
  /** The hours used before the current trial; null until the PC checks in after it was started again. */
  beforeTrialMs: number | null;
}

export interface PendingCode {
  codeHash: string;
  email: string;
  expiresAt: number;
  attempts: number;
}

export interface FeedbackRecord {
  licenceId: string;
  appVersion: string;
  body: string;
  at: number;
}

export interface AdminEvent {
  at: number;
  action: string;
  scope: string;
  client: string;
  detail: string | null;
}

export interface ConsentRecord {
  licenceId: string;
  kind: ConsentKind;
  granted: boolean;
  quote: string;
  displayName: string | null;
  at: number;
}

/**
 * activated: a PC claimed the code. activated_again: the same PC entered it once more.
 * refused: another PC tried it. confirmed: the PC reported back with the licence it had saved.
 */
export type LicenceAction = "activated" | "activated_again" | "refused" | "confirmed";

export interface LicenceEvent {
  action: LicenceAction;
  machineHash: string;
  at: number;
}

export interface ActivationSummary {
  /** Null while the code is unused, and for a PC that claimed it before the history existed. */
  activatedAt: number | null;
  confirmedAt: number | null;
  refusals: number;
}

export interface TesterSummary {
  licence: LicenceRecord;
  activation: ActivationSummary;
  /** The Paddle transaction or subscription that paid for it. */
  purchaseId: string | null;
  email: string | null;
  feedbackCount: number;
  consents: ConsentRecord[];
}

export interface LicenceStore {
  findByIdentity(emailHash: string, machineHash: string): Promise<LicenceRecord[]>;
  getLicence(licenceId: string): Promise<LicenceRecord | null>;
  /** The Paddle transaction or subscription that paid for it; null for any other licence. */
  purchaseOf(licenceId: string): Promise<string | null>;
  /** Claims the code for the PC, or refuses it, and records which in the same transaction. */
  bindRedeemCode(codeHash: string, machineHash: string, at: number): Promise<LicenceRecord | null>;
  /** Records the first time only. */
  confirmActivation(licenceId: string, machineHash: string, at: number): Promise<void>;
  /** Newest first. */
  listLicenceEvents(licenceId: string): Promise<LicenceEvent[]>;
  saveLicence(record: LicenceRecord): Promise<void>;
  saveLicenceWithAudit?(record: LicenceRecord, event: AdminEvent): Promise<void>;
  getUsage(licenceId: string): Promise<LicenceUsage>;
  /** Also fixes where a trial that was started again counts its hours from. */
  raiseUsage(licenceId: string, usedMs: number): Promise<LicenceUsage>;
  createTrial(record: LicenceRecord, email: string): Promise<"created" | "conflict">;
  isCodeLocked?(key: string, now: number, maxAttempts: number): Promise<boolean>;
  issueCode(
    key: string,
    code: Omit<PendingCode, "attempts">,
    now: number,
    maxAttempts: number,
  ): Promise<boolean>;
  consumeCodeAttempt(key: string): Promise<PendingCode | null>;
  countHit(bucket: string, windowStart: number): Promise<number>;
  peekHits(bucket: string, windowStart: number): Promise<number>;
  addAdminEvent(event: AdminEvent): Promise<void>;
  addFeedback(record: FeedbackRecord): Promise<void>;
  addConsent(record: ConsentRecord): Promise<void>;
  listTesters(): Promise<TesterSummary[]>;
  listFeedback(licenceId: string): Promise<FeedbackRecord[]>;
  ping(): Promise<void>;
}

export type PurchaseKind = "perpetual" | "subscription";

/** What one Paddle transaction (perpetual) or subscription entitles its buyer to. */
export interface PurchaseRecord {
  sourceId: string;
  kind: PurchaseKind;
  customerId: string;
  quantity: number;
  expiresAt: number | null;
  /** When Paddle reached this state; an older state never replaces a newer one. */
  stateAt: number;
}

export interface PurchaseSeat {
  licenceId: string;
  redeemCodeHash: string;
}

export interface PurchaseStore {
  /**
   * Records the state, adds the seats that are missing and moves every seat's end date. With
   * `keepSeats`, a smaller quantity than the stored one is not taken.
   */
  applyPurchase(record: PurchaseRecord, seats: PurchaseSeat[], keepSeats: boolean): Promise<void>;
  getPurchase(sourceId: string): Promise<(PurchaseRecord & { mailedQuantity: number }) | null>;
  markMailed(sourceId: string, quantity: number): Promise<void>;
}

export interface PurchaseMailer {
  sendLicences(email: string, kind: PurchaseKind, codes: string[]): Promise<void>;
}

export interface Mailer {
  sendCode(email: string, code: string): Promise<void>;
}

export interface Clock {
  now(): number;
}
