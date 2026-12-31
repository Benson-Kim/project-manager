import { randomBytes } from "crypto";
import {
  evaluate,
  openCheckIn,
  openLicence,
  proofOfPossession,
  readMark,
  readUsage,
  sealMark,
  sealStateMac,
  sealUsage,
  trustedNow,
  usageLimit,
  verifyStateMac,
  type Anchor,
  type Licence,
  type LicenceKind,
  type LicenceStatus,
  type PublicKeys,
  type SignedDocument,
} from "./policy";
import type { ConsentChoice } from "./consent";
import { judgeKept, type KeptMark } from "./kept";
import type { SupportRef } from "./licence-text";
import { LicenceServiceError } from "./service-client";
import { thisHost, type LicenceState, type StateStore } from "./state-file";

export const CHECK_IN_EVERY = 6 * 60 * 60 * 1000;
export const MARK_EVERY = 5 * 60 * 1000;

/** Enough of an ID for support to find it, and no more. */
const REFERENCE_LENGTH = 8;

const RANK: Record<LicenceKind, number> = { trial: 0, free: 1, full: 2 };

function supersedes(offered: Licence, held: Licence | null): boolean {
  if (!held) return true;
  if (RANK[offered.kind] !== RANK[held.kind]) return RANK[offered.kind] > RANK[held.kind];
  return offered.startsAt > held.startsAt;
}

export type MirroredState = Pick<
  LicenceState,
  "licence" | "checkIn" | "mark" | "usage" | "stateMac"
>;

export interface TrialAllowance {
  usedMs: number;
  limitMs: number;
}

export interface LicenceMirror {
  read(): Promise<MirroredState | null>;
  write(state: MirroredState, opts?: { forceUserReplace?: boolean }): Promise<void>;
}

export interface LicenceService {
  post(path: string, body: Record<string, unknown>): Promise<unknown>;
}

export type LicenceReply = { ok: true; status: LicenceStatus } | { ok: false; reason: string };

type Sent = { ok: true; reply: unknown } | { ok: false; reason: string };

export interface ManagerDeps {
  enforce: boolean;
  keys: PublicKeys;
  machineHash: string;
  store: StateStore;
  mirror: LicenceMirror | null;
  service: LicenceService | null;
  /** Null or left out where earlier use gives nothing, as in a beta build. */
  kept?: KeptMark | null;
  log?: { warn(message: string): void };
  wall?: () => number;
  monotonic?: () => number;
}

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class LicenceManager {
  private state: LicenceState;
  private anchor: Anchor | null = null;
  private seenUsedMs = 0;
  /**
   * Counts the changes to the state; `mirrored` is the count the database copy has. The state as
   * loaded counts as one, as the copy may not have it.
   */
  private changes = 1;
  private mirrored = 0;
  /** Counts the requests to replace the user row outright; `replaced` is the count carried out. */
  private replacements = 0;
  private replaced = 0;
  private writing: Promise<void> = Promise.resolve();
  private keptNow = false;
  private mirrorHeld = false;
  private readonly wall: () => number;
  private readonly monotonic: () => number;

  constructor(private readonly deps: ManagerDeps) {
    this.state = deps.store.read();
    this.wall = deps.wall ?? Date.now;
    this.monotonic = deps.monotonic ?? (() => performance.now());
  }

  get markKey(): string {
    return this.state.markKey;
  }

  /** This installation was in use before the app checked its licence, so it keeps full use. */
  get kept(): boolean {
    return this.keptNow;
  }

  /** Kept, and not following a paid or free licence that is in force: what the screens show. */
  get keptInUse(): boolean {
    if (!this.keptNow) return false;
    const kind = this.licence()?.kind;
    return !kind || kind === "trial" || this.judged(false) !== "active";
  }

  /** The licence that limits which updates are offered; a kept installation is offered all. */
  updateLicence(): Licence | null {
    return this.keptNow ? null : this.licence();
  }

  async start(): Promise<LicenceStatus> {
    await this.readKept();
    await this.adoptMirror();
    this.anchor = {
      serverTime: Math.max(this.trustedMark() ?? 0, this.lastServerTime() ?? 0, this.wall()),
      monotonicAt: this.monotonic(),
    };
    return this.status();
  }

  status(): LicenceStatus {
    return this.judged(this.keptNow);
  }

  private judged(kept: boolean): LicenceStatus {
    const status = this.statusAt(this.now(), kept);
    if (status !== "expired") return status;
    // A PC clock that runs, or once ran, ahead is not the end. Only the hours of use say that, or a
    // time neither the PC's clock as it stands nor the service's last word can doubt.
    const known = Math.min(this.clock(), Math.max(this.wall(), this.lastServerTime() ?? 0));
    return this.statusAt(known, kept) === "expired" ? status : "reconnect";
  }

  private statusAt(now: number, kept: boolean): LicenceStatus {
    return evaluate({
      enforce: this.deps.enforce,
      kept,
      licence: this.licence(),
      machineHash: this.deps.machineHash,
      now,
      lastServerTime: this.lastServerTime(),
      markTrusted: this.trustedMark() !== null,
      usedMs: this.usedMs(),
    });
  }

  usedMs(usage: unknown = this.state.usage): number {
    const licence = this.licence();
    if (!licence) return 0;
    if (usage === this.state.usage && !this.hasValidCombinedState(this.state)) {
      return Infinity;
    }
    const localUsed = readUsage(usage, licence.licenceId, this.key());
    if (!Number.isFinite(localUsed)) return Infinity;
    const floored = Math.max(localUsed, this.lastServerUsedMs(licence), this.seenUsedMs);
    if (usage === this.state.usage) this.seenUsedMs = floored;
    return floored;
  }

  reference(): SupportRef {
    return {
      licence: this.licence()?.licenceId.slice(0, REFERENCE_LENGTH) ?? null,
      pc: this.deps.machineHash.slice(0, REFERENCE_LENGTH),
    };
  }

  allowance(): TrialAllowance | null {
    const licence = this.licence();
    if (licence?.kind !== "trial") return null;
    const limitMs = usageLimit(licence);
    return { usedMs: Math.min(this.usedMs(), limitMs), limitMs };
  }

  recordUse(ms: number): void {
    const licence = this.licence();
    const used = this.usedMs();
    if (licence?.kind !== "trial" || !(ms > 0) || !Number.isFinite(used)) return;
    const limit = usageLimit(licence);
    if (used >= limit) return;
    const nextUsage = this.sealUsed(licence, used + Math.round(ms));
    this.seenUsedMs = Math.min(limit, used + Math.round(ms));
    this.state = this.withStateMac({ ...this.state, usage: nextUsage });
    this.save();
    this.changes++;
    // The web server reads the database copy, so the end of the hours cannot wait for the next tick.
    if (this.seenUsedMs >= limit) void this.flushMirror();
  }

  private sealUsed(licence: Licence, ms: number) {
    return sealUsage(licence.licenceId, Math.min(usageLimit(licence), ms), this.key());
  }

  licence(): Licence | null {
    const licence = openLicence(this.state.licence, this.deps.keys);
    return licence?.machineHash === this.deps.machineHash ? licence : null;
  }

  async adopt(document: unknown): Promise<LicenceStatus> {
    return (await this.accept(document)) === null ? this.checkIn() : this.status();
  }

  async requestTrial(email: string): Promise<LicenceReply> {
    return this.replied(
      await this.send("/v1/trial/start", { email, machineHash: this.deps.machineHash }),
    );
  }

  async verifyTrial(email: string, code: string): Promise<LicenceReply> {
    return this.obtain("/v1/trial/verify", { email, machineHash: this.deps.machineHash, code });
  }

  async redeem(code: string): Promise<LicenceReply> {
    return this.obtain("/v1/licence/redeem", { code, machineHash: this.deps.machineHash });
  }

  async sendFeedback(body: string, appVersion: string): Promise<LicenceReply> {
    const licence = this.licence();
    if (!licence) return { ok: false, reason: "unlicensed" };
    const cleanBody = body.trim();
    const proof = this.proofFor(
      `feedback:${licence.licenceId}:${this.deps.machineHash}:${appVersion}:${cleanBody}`,
    );
    return this.asLicensee("/v1/feedback", { body: cleanBody, appVersion, proof });
  }

  async setConsent(choice: ConsentChoice): Promise<LicenceReply> {
    const licence = this.licence();
    if (!licence) return { ok: false, reason: "unlicensed" };
    const cleanQuote = (choice.quote ?? "").trim();
    const cleanName = (choice.displayName ?? "").trim();
    const proof = this.proofFor(
      `consent:${licence.licenceId}:${this.deps.machineHash}:${choice.kind}:${choice.granted}:${cleanQuote}:${cleanName}`,
    );
    return this.asLicensee("/v1/consent", { ...choice, proof });
  }

  /** `failed` is told why when the service was asked and gave no usable answer. */
  async checkIn(failed?: (reason: string) => void): Promise<LicenceStatus> {
    await this.flushMirror();
    const licence = this.licence();
    if (!licence || !this.deps.service) return this.status();
    const nonce = randomBytes(18).toString("base64url");
    const expected = { licenceId: licence.licenceId, machineHash: this.deps.machineHash, nonce };
    try {
      const used = this.usedMs();
      const rawUsage = readUsage(this.state.usage, licence.licenceId, this.key());
      // A forged/tampered usage counter itself still reports the trial cap (anti-tamper);
      // a stateMac-only mismatch (e.g. restore/shared-PC) reports known-good usage so D1 isn't burned.
      const reportableUsed = Number.isFinite(used)
        ? used
        : !Number.isFinite(rawUsage)
          ? usageLimit(licence)
          : Math.max(rawUsage, this.lastServerUsedMs(licence), this.seenUsedMs);
      const usedMs = Math.min(reportableUsed, usageLimit(licence));
      const proof = this.proofFor(
        `checkin:${licence.licenceId}:${this.deps.machineHash}:${nonce}:${usedMs}`,
      );
      const reply = await this.deps.service.post("/v1/checkin", { ...expected, usedMs, proof });
      const opened = openCheckIn(reply, this.deps.keys, expected);
      if (opened) {
        this.anchor = { serverTime: opened.serverTime, monotonicAt: this.monotonic() };
        this.seenUsedMs = Math.max(this.seenUsedMs, opened.usedMs);
        const needsUsageHeal = !Number.isFinite(used) || opened.usedMs > used;
        const nextMark = sealMark(opened.serverTime, this.key());
        const nextUsage = needsUsageHeal
          ? this.sealUsed(opened.licence, opened.usedMs)
          : this.state.usage;
        this.state = this.withStateMac({
          ...this.state,
          licence: opened.licenceDocument,
          checkIn: reply as SignedDocument,
          mark: nextMark,
          usage: nextUsage,
        });
        await this.persist({ forceUserReplace: true });
      } else {
        failed?.("failed");
      }
    } catch (error) {
      if (!(error instanceof LicenceServiceError)) throw error;
      failed?.(error.code);
    }
    return this.status();
  }

  async refreshMark(): Promise<void> {
    const mark = this.trustedMark();
    if (mark === null) return;
    const now = this.clock();
    if (now <= mark) return this.flushMirror();
    this.state = this.withStateMac({ ...this.state, mark: sealMark(now, this.key()) });
    await this.persist();
  }

  /**
   * Called once a restore has ended, before the web server starts. A database whose upgrade failed
   * takes no licence row until Modulus restarts: the upgrade's next run would find the row and not
   * mark the database, which would lock out an installation that was in use.
   */
  async afterRestore(upgraded: boolean, announce?: (status: LicenceStatus) => void): Promise<void> {
    if (!upgraded) this.mirrorHeld = true;
    await this.readKept();
    if (upgraded) await this.flushAfterRestore(announce);
  }

  private async readKept(): Promise<void> {
    if (!this.deps.kept) return;
    const hash = this.deps.machineHash;
    const sealed = this.state.keptUse?.hash === hash;
    const answer = await judgeKept(this.deps.kept, sealed, this.deps.log);
    this.keptNow = answer.kept;
    if (answer.seal && !sealed) {
      this.state.keptUse = { hash, host: thisHost() };
      this.save();
    }
  }

  /**
   * Re-mirrors active licence state after a backup restore overwrote the database. With no licence
   * here, the restored database may hold this PC's: it is then checked with the service, and
   * `announce` is told the result. The restore does not wait for that.
   */
  async flushAfterRestore(announce?: (status: LicenceStatus) => void): Promise<void> {
    if (this.licence()) {
      this.changes++;
      return this.flushMirror({ forceUserReplace: true });
    }
    await this.adoptMirror();
    if (!this.licence()) return;
    void this.checkIn()
      .then(announce)
      .catch((error) => this.deps.log?.warn(`licence: check-in failed: ${describe(error)}`));
  }

  schedule(onStatus: (status: LicenceStatus) => void): () => void {
    const timers = [
      setInterval(() => void this.checkIn().then(onStatus, () => undefined), CHECK_IN_EVERY),
      setInterval(
        () =>
          void this.refreshMark().then(
            () => onStatus(this.status()),
            () => undefined,
          ),
        MARK_EVERY,
      ),
    ];
    for (const timer of timers) timer.unref();
    return () => timers.forEach(clearInterval);
  }

  private async accept(document: unknown): Promise<string | null> {
    const offered = openLicence(document, this.deps.keys);
    if (offered?.machineHash !== this.deps.machineHash) return "invalid";
    const held = this.licence();
    if (held && RANK[offered.kind] < RANK[held.kind]) return "already_licensed";
    this.state = this.withStateMac({
      ...this.state,
      licence: document as SignedDocument,
      checkIn: null,
    });
    await this.persist();
    return null;
  }

  private async obtain(path: string, body: Record<string, unknown>): Promise<LicenceReply> {
    const sent = await this.send(path, body);
    if (!sent.ok) return sent;
    const refused = await this.accept(sent.reply);
    if (refused) return { ok: false, reason: refused };
    return { ok: true, status: await this.checkIn() };
  }

  private async asLicensee(path: string, body: Record<string, unknown>): Promise<LicenceReply> {
    const licence = this.licence();
    if (!licence) return { ok: false, reason: "unlicensed" };
    const owner = { licenceId: licence.licenceId, machineHash: this.deps.machineHash };
    return this.replied(await this.send(path, { ...body, ...owner }));
  }

  private async send(path: string, body: Record<string, unknown>): Promise<Sent> {
    if (!this.deps.service) return { ok: false, reason: "offline" };
    try {
      return { ok: true, reply: await this.deps.service.post(path, body) };
    } catch (error) {
      if (error instanceof LicenceServiceError) return { ok: false, reason: error.code };
      throw error;
    }
  }

  private replied(sent: Sent): LicenceReply {
    return sent.ok ? { ok: true, status: this.status() } : sent;
  }

  private key(): Buffer {
    return Buffer.from(this.state.markKey, "base64url");
  }

  private proofFor(canonical: string): string {
    const doc = this.state.licence;
    if (!doc) return "";
    let popKey = doc.sig;
    try {
      const payload = JSON.parse(Buffer.from(doc.payload, "base64url").toString("utf8")) as {
        pop?: unknown;
      };
      if (typeof payload.pop === "string" && payload.pop.length > 0) popKey = payload.pop;
    } catch {
      /* fall back to doc.sig for mock documents */
    }
    return proofOfPossession(popKey, canonical);
  }

  private hasValidCombinedState(
    state: Pick<LicenceState, "licence" | "mark" | "usage" | "stateMac">,
  ): boolean {
    if (state.stateMac === undefined || state.stateMac === null) return true;
    const licence = openLicence(state.licence, this.deps.keys);
    if (!licence) return false;
    return verifyStateMac(state.stateMac, licence.licenceId, state.mark, state.usage, this.key());
  }

  private withStateMac(next: LicenceState): LicenceState {
    const licence = openLicence(next.licence, this.deps.keys);
    const key = Buffer.from(next.markKey, "base64url");
    return {
      ...next,
      stateMac: licence ? sealStateMac(licence.licenceId, next.mark, next.usage, key) : null,
    };
  }

  private trustedMark(mark: unknown = this.state.mark): number | null {
    if (mark === this.state.mark && !this.hasValidCombinedState(this.state)) return null;
    const at = readMark(mark, this.key());
    return typeof at === "number" ? at : null;
  }

  private lastServerCheckIn(licence = this.licence()) {
    if (!licence) return null;
    const expected = { licenceId: licence.licenceId, machineHash: this.deps.machineHash };
    return openCheckIn(this.state.checkIn, this.deps.keys, expected);
  }

  private lastServerTime(): number | null {
    return this.lastServerCheckIn()?.serverTime ?? null;
  }

  private lastServerUsedMs(licence = this.licence()): number {
    return this.lastServerCheckIn(licence)?.usedMs ?? 0;
  }

  /**
   * The time the licence is judged by. Like the web server, never earlier than this PC's clock, so
   * both refuse changes when the clock is moved forward. See status() for what that may not say.
   */
  now(): number {
    return Math.max(this.clock(), this.wall());
  }

  /** The time that is sealed into the mark, which a clock moved forward must not push on. */
  private clock(): number {
    const floors = [this.trustedMark() ?? 0, this.lastServerTime() ?? 0];
    return trustedNow({
      wall: this.wall(),
      monotonic: this.monotonic(),
      anchor: this.anchor,
      floors,
    });
  }

  private async adoptMirror(): Promise<void> {
    const mirrored = await this.deps.mirror?.read().catch(() => null);
    if (!mirrored) return;
    const next = { ...this.state };
    const theirs = openLicence(mirrored.licence, this.deps.keys);
    let adopted = false;
    if (theirs?.machineHash === this.deps.machineHash && supersedes(theirs, this.licence())) {
      next.licence = mirrored.licence;
      next.checkIn = mirrored.checkIn;
      adopted = true;
    }
    const combinedMirroredOk =
      mirrored.stateMac === undefined ||
      mirrored.stateMac === null ||
      (theirs !== null &&
        verifyStateMac(
          mirrored.stateMac,
          theirs.licenceId,
          mirrored.mark,
          mirrored.usage,
          this.key(),
        ));
    if (combinedMirroredOk) {
      const mirroredMark = readMark(mirrored.mark, this.key());
      if (typeof mirroredMark === "number" && mirroredMark > (this.trustedMark() ?? -1)) {
        next.mark = mirrored.mark;
      }
      const licenceForUsage = openLicence(next.licence, this.deps.keys);
      const theirUsage = licenceForUsage
        ? readUsage(mirrored.usage, licenceForUsage.licenceId, this.key())
        : 0;
      const curUsage = licenceForUsage
        ? readUsage(next.usage, licenceForUsage.licenceId, this.key())
        : 0;
      if (Number.isFinite(theirUsage) && theirUsage > curUsage) {
        next.usage = mirrored.usage;
      }
    }
    const effectiveLicence = openLicence(next.licence, this.deps.keys);
    // A lost mark is made up from the PC clock only where no end date depends on it; otherwise
    // deleting the state file and turning the clock back would reopen a trial offline.
    if (effectiveLicence?.expiresAt === null && readMark(next.mark, this.key()) === "none") {
      const checkIn = openCheckIn(next.checkIn, this.deps.keys, {
        licenceId: effectiveLicence.licenceId,
        machineHash: this.deps.machineHash,
      });
      next.mark = sealMark(
        Math.max(checkIn?.serverTime ?? 0, effectiveLicence.startsAt, this.wall()),
        this.key(),
      );
      adopted = true;
    }
    this.state = this.withStateMac(next);
    this.save();
    // Flush a clean per-user UserState row to SQL when adopting a shared-PC machine licence
    // or when this account had no UserState row yet. A row this PC's key cannot verify was sealed
    // with a lost one: the database would keep it for its later mark, so it is replaced outright.
    if (adopted || mirrored.mark === null || !combinedMirroredOk) {
      this.changes++;
      await this.flushMirror({ forceUserReplace: !combinedMirroredOk });
    }
  }

  private save(): void {
    // Kept only beside this PC's own licence, for a day when its id cannot be read.
    if (this.licence()) {
      this.state.machine = { hash: this.deps.machineHash, host: thisHost() };
    }
    try {
      this.deps.store.write(this.state);
    } catch (error) {
      this.deps.log?.warn(`licence: saving the state failed: ${describe(error)}`);
    }
  }

  private async persist(opts?: { forceUserReplace?: boolean }): Promise<void> {
    this.save();
    this.changes++;
    await this.flushMirror(opts);
  }

  /** One write at a time, so that an older state can never land on top of a newer one. */
  private flushMirror(opts?: { forceUserReplace?: boolean }): Promise<void> {
    if (opts?.forceUserReplace) this.replacements++;
    this.writing = this.writing.then(() => this.writeMirror());
    return this.writing;
  }

  /** Writes the state as it is by now. Never rejects, so that a failure does not end the queue. */
  private async writeMirror(): Promise<void> {
    const changes = this.changes;
    const replacements = this.replacements;
    // Stays due until a replacing write succeeds: the database would ignore a plain one.
    const replace = replacements !== this.replaced;
    if (changes === this.mirrored && !replace) return;
    // A database row without a licence says nothing, and would look as if this copy had written one.
    if (this.mirrorHeld || !this.deps.mirror || !this.licence()) return;
    const { licence, checkIn, mark, usage, stateMac } = this.state;
    try {
      await this.deps.mirror.write(
        { licence, checkIn, mark, usage, stateMac },
        replace ? { forceUserReplace: true } : undefined,
      );
      this.mirrored = changes;
      this.replaced = replacements;
    } catch (error) {
      this.deps.log?.warn(`licence: saving the database copy failed: ${describe(error)}`);
    }
  }
}
