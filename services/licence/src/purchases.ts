import { hmacSha256Base64Url, sha256Hex } from "./crypto";
import type { PaddleApi, PaddlePrices } from "./paddle";
import type { PurchaseMailer, PurchaseRecord, PurchaseSeat, PurchaseStore } from "./ports";

/**
 * How long a subscription licence outlives the period it was paid for. It covers the time a PC
 * needs to pick up a renewal at its next check-in, a spell offline, and a failed card being retried.
 */
export const SUBSCRIPTION_GRACE = 7 * 24 * 60 * 60 * 1000;

export interface PurchaseDeps {
  store: PurchaseStore;
  api: PaddleApi;
  mailer: PurchaseMailer;
  prices: PaddlePrices;
  /** Codes are derived from this, so it must never change once something has been sold. */
  codeKey: string;
}

export type PurchaseResult = {
  type: string;
  outcome: string;
  purchase: string | null;
  /** Prices on the event that PADDLE_PRICES does not name, for the owner to look at. */
  unlisted?: string;
};

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

function id(value: unknown, prefix: string): string {
  if (typeof value !== "string" || !value.startsWith(`${prefix}_`)) {
    throw new Error(`paddle: no ${prefix} id`);
  }
  return value;
}

function time(value: unknown): number {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) throw new Error("paddle: no time");
  return at;
}

const listOf = (items: unknown): unknown[] => (Array.isArray(items) ? items : []);

const priceOf = (item: unknown): string => String(fields(fields(item).price).id ?? "none");

const unnamed = (items: unknown, priceIds: readonly string[]): string[] =>
  listOf(items)
    .map(priceOf)
    .filter((priceId) => !priceIds.includes(priceId));

function quantityOf(items: unknown, priceIds: readonly string[]): number {
  let total = 0;
  for (const item of listOf(items)) {
    const { quantity } = fields(item);
    if (!priceIds.includes(priceOf(item))) continue;
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 1) {
      throw new Error("paddle: bad quantity");
    }
    total += quantity as number;
  }
  return total;
}

/** When the PCs on a subscription stop working, from its state in Paddle. */
function subscriptionEnd(subscription: Fields): number {
  const period = fields(subscription.current_billing_period);
  switch (subscription.status) {
    case "active":
    case "trialing":
      return time(period.ends_at) + SUBSCRIPTION_GRACE;
    case "past_due":
      // The period has already moved on to the one that was not paid for.
      return time(period.starts_at) + SUBSCRIPTION_GRACE;
    case "paused":
      return time(subscription.paused_at ?? subscription.updated_at);
    case "canceled":
      return time(subscription.canceled_at ?? subscription.updated_at);
    default:
      throw new Error("paddle: unknown subscription status");
  }
}

/** Turns Paddle's events into licences. Every step can be repeated: Paddle retries and reorders. */
export class PurchaseService {
  constructor(private readonly deps: PurchaseDeps) {}

  async handle(event: unknown): Promise<PurchaseResult> {
    const unlisted = new Set<string>();
    const result = await this.route(event, unlisted);
    if (unlisted.size === 0) return result;
    return { ...result, unlisted: [...unlisted].join(",").slice(0, 200) };
  }

  private async route(event: unknown, unlisted: Set<string>): Promise<PurchaseResult> {
    const { event_type, occurred_at, data } = fields(event);
    const type = typeof event_type === "string" ? event_type.slice(0, 64) : "unknown";
    const entity = fields(data);
    const done = (outcome: string, purchase: string | null = null) => ({ type, outcome, purchase });

    if (type === "transaction.completed") {
      const sold: string[] = [];
      this.noteUnlisted(entity.items, unlisted);
      const quantity = quantityOf(entity.items, this.deps.prices.perpetual ?? []);
      if (quantity > 0) {
        // A completed sale never takes codes back, whatever a repeat of it can still recognise.
        await this.apply(
          {
            sourceId: id(entity.id, "txn"),
            kind: "perpetual",
            customerId: id(entity.customer_id, "ctm"),
            quantity,
            expiresAt: null,
            stateAt: time(occurred_at),
          },
          true,
        );
      }
      // A repeat still sends codes that are owed after their price has left the settings.
      const txn = typeof entity.id === "string" ? entity.id : "";
      if (quantity > 0 || (await this.deps.store.getPurchase(txn))?.quantity) {
        await this.mailNew(txn);
        sold.push(txn);
      }
      if (entity.subscription_id) {
        const sourceId = id(entity.subscription_id, "sub");
        if (await this.syncSubscription(sourceId, unlisted)) {
          await this.mailNew(sourceId);
          sold.push(sourceId);
        }
      }
      return sold.length > 0 ? done("fulfilled", sold.join(",")) : done("not_ours");
    }

    if (type.startsWith("subscription.")) {
      const sourceId = id(entity.id, "sub");
      if (!(await this.syncSubscription(sourceId, unlisted))) return done("not_ours");
      // The first codes go out with the payment; this only covers PCs added later.
      const purchase = await this.deps.store.getPurchase(sourceId);
      if (purchase && purchase.mailedQuantity > 0) await this.mailNew(sourceId);
      return done("synced", sourceId);
    }

    if (type === "adjustment.created" || type === "adjustment.updated") {
      return this.adjust(entity, time(occurred_at), done);
    }
    return done("ignored");
  }

  /** Sends every code of a purchase again, to the address Paddle holds for the buyer now. */
  async resend(sourceId: string): Promise<boolean> {
    const purchase = await this.deps.store.getPurchase(sourceId);
    if (!purchase || purchase.quantity === 0) return false;
    await this.mail(purchase, 0);
    return true;
  }

  /**
   * Ends a one-off purchase that was refunded in full or charged back. A subscription's end comes
   * from its own status, so refunding one of its payments does not stop it.
   */
  private async adjust(
    adjustment: Fields,
    at: number,
    done: (outcome: string, purchase?: string | null) => PurchaseResult,
  ): Promise<PurchaseResult> {
    const ends =
      (adjustment.action === "refund" || adjustment.action === "chargeback") &&
      adjustment.type === "full";
    const restores = adjustment.action === "chargeback_reverse";
    if (adjustment.status !== "approved" || !(ends || restores)) return done("ignored");
    const sourceId = id(adjustment.transaction_id, "txn");
    const purchase = await this.deps.store.getPurchase(sourceId);
    if (!purchase) {
      if (adjustment.subscription_id || restores) return done("not_ours");
      // Remembered, so a payment event that arrives after its own refund issues nothing.
      await this.apply(
        {
          sourceId,
          kind: "perpetual",
          customerId: id(adjustment.customer_id, "ctm"),
          quantity: 0,
          expiresAt: at,
          stateAt: at,
        },
        true,
      );
      return done("ended", sourceId);
    }
    await this.apply({ ...purchase, expiresAt: ends ? at : null, stateAt: at }, true);
    return done(ends ? "ended" : "restored", sourceId);
  }

  private noteUnlisted(items: unknown, unlisted: Set<string>): void {
    for (const priceId of unnamed(items, Object.values(this.deps.prices).flat())) {
      unlisted.add(priceId);
    }
  }

  private async syncSubscription(subscriptionId: string, unlisted: Set<string>): Promise<boolean> {
    const subscription = fields(await this.deps.api.subscription(subscriptionId));
    const { monthly = [], yearly = [] } = this.deps.prices;
    const recurring = [...monthly, ...yearly];
    this.noteUnlisted(subscription.items, unlisted);
    const quantity = quantityOf(subscription.items, recurring);
    if (quantity === 0 && !(await this.deps.store.getPurchase(subscriptionId))) return false;
    // Only items wholly on known prices may take PCs away. A price left out of the settings, or a
    // move to another product, keeps them; the state and end date still come from Paddle.
    const keepSeats = quantity === 0 || unnamed(subscription.items, recurring).length > 0;
    await this.apply(
      {
        sourceId: subscriptionId,
        kind: "subscription",
        customerId: id(subscription.customer_id, "ctm"),
        quantity,
        expiresAt: subscriptionEnd(subscription),
        stateAt: time(subscription.updated_at),
      },
      keepSeats,
    );
    return true;
  }

  private async apply(record: PurchaseRecord, keepSeats: boolean): Promise<void> {
    const seats: PurchaseSeat[] = [];
    for (let seat = 0; seat < record.quantity; seat++) {
      seats.push({
        licenceId: await this.derive("licence", record.sourceId, seat),
        redeemCodeHash: await sha256Hex(await this.derive("code", record.sourceId, seat)),
      });
    }
    await this.deps.store.applyPurchase(record, seats, keepSeats);
  }

  private async mailNew(sourceId: string): Promise<void> {
    const purchase = await this.deps.store.getPurchase(sourceId);
    if (purchase && purchase.quantity > purchase.mailedQuantity) {
      await this.mail(purchase, purchase.mailedQuantity);
    }
  }

  private async mail(purchase: PurchaseRecord, from: number): Promise<void> {
    const codes: string[] = [];
    for (let seat = from; seat < purchase.quantity; seat++) {
      codes.push(await this.derive("code", purchase.sourceId, seat));
    }
    const email = await this.deps.api.customerEmail(purchase.customerId);
    await this.deps.mailer.sendLicences(email, purchase.kind, codes);
    await this.deps.store.markMailed(purchase.sourceId, purchase.quantity);
  }

  /** Derived, not random: a retry mails the same code, and only its hash is ever stored. */
  private async derive(use: "licence" | "code", sourceId: string, seat: number): Promise<string> {
    const full = await hmacSha256Base64Url(this.deps.codeKey, `modulus-${use}:${sourceId}:${seat}`);
    return full.slice(0, 22);
  }
}
