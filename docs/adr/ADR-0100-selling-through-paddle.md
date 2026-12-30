# ADR-0100: Selling licences through Paddle

- Status: Proposed
- Date: 2026-12-17
- Module: licence service, desktop (licence client). Builds on ADR-0068 and ADR-0072

## Context

Modulus is to be sold as a one-off licence and as a subscription, for one or more PCs (user,
2026-12-17). Paddle is the merchant of record: it takes the payment, handles the tax and invoices the
buyer. ADR-0068 already has redeem codes and signed "full" licences, but a full licence never ends.

## Decision

1. **The licence service sells, not the app.** `/buy` on the service opens Paddle's checkout. The
   desktop only opens that page in the browser; the Next.js server and the project database know
   nothing about payments.
2. **One code per PC.** The quantity bought is the number of codes emailed. Each is an ordinary redeem
   code, so activation is unchanged.
3. **Codes are derived, not stored.** A code is an HMAC of the Paddle transaction or subscription ID and
   the seat number. A retried webhook therefore mails the same code, and the database still holds only
   hashes. The key (`PURCHASE_CODE_KEY`) must never change.
4. **Webhooks may be late, repeated or out of order.** The signature is checked over the raw body, with
   a time limit of 60 seconds. For a subscription the event is only a signal: the service reads the
   current subscription from Paddle's API. Each purchase keeps the time of its state, and an older state
   never replaces a newer one. A failure answers 500, so Paddle tries again.
5. **A subscription is a full licence with an end date:** the paid period plus 7 days. The week covers a
   PC picking up the renewal at its next check-in, a spell offline, and a failed card being retried.
   Cancelled and paused subscriptions end when Paddle says they ended. No new licence kind is needed.
6. **The desktop honours the end date of any full licence.** Until then it works offline without the
   trial's 24-hour limit. After it the app is read-only and export keeps working, as for a trial.
7. **Refunds.** A full refund or a chargeback ends a one-off licence; a chargeback that is reversed
   restores it. A partial refund changes nothing. Refunding a subscription payment does not end the
   subscription: cancel it in Paddle.
8. **Fewer PCs.** When a subscription's quantity goes down, the most recently issued codes end.
9. **Activation history.** The service records each activation of a code in the same transaction, every
   refusal on another PC, and the first check-in made with the saved licence. It stays in the service's
   database, append-only, with anonymous PC IDs; the customer's own database holds none of it.

## Consequences

- A one-off licence needs no check-in (ADR-0068), so a refunded one keeps working on a PC that never
  goes online again. Accepted.
- A code stays with the PC that used it. Moving a licence to another PC still needs the admin.
- The service now needs Paddle's API to be up to issue a subscription or to find a buyer's email. If it
  is down, Paddle's retries deliver the codes later.
- The service stores the Paddle customer ID of a purchase, not the buyer's email.

## Alternatives rejected

- **A random code per seat.** A mail failure would lose it, or the code would have to be stored.
- **Trusting the subscription in the event.** Events can arrive in the wrong order and would need a
  history to sort out.
- **Paddle's checkout inside the app.** It would load a payment page in Electron for no gain.
