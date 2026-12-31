# Licence service

Issues and checks Modulus licences: the 14-day trial, free and full licences, check-ins, feedback and
testimonial consent. It runs as a Cloudflare Worker with a D1 database. Every licence and check-in reply is
signed with Ed25519; the desktop app holds only the public key.

## Deploy

1. Copy `wrangler.toml.example` to `wrangler.toml` (it is not committed) and set `MAIL_FROM`.
2. Run `npm ci` in `services/licence` once; it installs the pinned wrangler used by the `npx wrangler` steps below. Then create the database, load the base schema and apply the migrations:

   ```bash
   npx wrangler d1 create modulus-licence
   ```

   Put the `database_id` it prints into `wrangler.toml`, then:

   ```bash
   npx wrangler d1 execute modulus-licence --remote --file=schema.sql
   npx wrangler d1 migrations apply modulus-licence --remote
   ```

   Migrations live in `migrations/` as `NNNN_name.sql` and are recorded by wrangler, so re-running the apply step only applies new ones. A database that already holds the base schema only needs the second command.

3. Make a signing key pair. This prints both keys once; never save the private key to a file:

   ```bash
   node -e "const k=require('crypto').generateKeyPairSync('ed25519');console.log('private:',k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));console.log('public:',k.publicKey.export({type:'spki',format:'der'}).toString('base64url'))"
   ```

4. Store the secrets (each command asks for the value):

   ```bash
   npx wrangler secret put SIGNING_KEY_PKCS8
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler secret put MAIL_API_KEY
   ```

   Then make the proof key, 32 or more random characters (`openssl rand -base64 32`), keep a copy in the
   password manager and store it:

   ```bash
   npx wrangler secret put PROOF_KEY
   ```

   A PC proves it holds its licence with a key made from `PROOF_KEY`. **Never change or remove it once set**:
   PCs that have checked in since could no longer check in. Without it, or with a shorter one, the service
   still works but those keys come from the signing key, and the admin page says so. Before putting it on a
   service that already runs, read "Turning on the proof key" below.

   `ADMIN_TOKEN` must be at least 32 characters; shorter tokens refuse every admin call.
   Optionally set `ADMIN_READ_TOKEN` (also 32 or more characters): it can list testers and feedback but cannot convert or mint licences. Every admin action is recorded in the append-only `admin_event` table. To rotate a token, run `wrangler secret put` again with a new value.
   Set `STRICT_CF_IP = "1"` (or `"true"`) in `wrangler.toml` `[vars]` in production behind Cloudflare so requests missing a valid `cf-connecting-ip` fail closed with `400 invalid_client_ip` instead of falling back to the shared `"unknown"` rate-limit bucket.

5. Deploy, then point the app at the service:

   ```bash
   npx wrangler deploy
   ```

   In the desktop repository's Actions variables, set `PM_LICENCE_PUBLIC_KEYS` to a JSON object
   holding the public key under the same `SIGNING_KID` (for example `{"k1":"MCow..."}`), and
   `PM_LICENCE_SERVICE_URL` to the `https://` address the deploy printed. The build bakes both into
   the app; with `PM_LICENSING` set to `enforce`, it stops when either is missing. `PM_LICENCE_URL` overrides it for local testing only.

## Activation history

`/admin` shows, for every redeem code, when a PC activated it, whether that PC reported back with the
licence it had saved, and how often another PC was refused. **Details** lists each event. It is kept in
the append-only `licence_event` table, in this service's database only; a PC appears as an anonymous ID.

- "Not yet confirmed by the PC" for more than a few minutes means the licence may not have arrived: the
  buyer can enter the same code again on that PC.
- A code activated before migration `0004` shows no date. Its PC is confirmed at its next check-in.
- A code that does not exist is not recorded.

Apply the migrations before deploying: without them, no code can be activated, no PC can check in and
`/health` answers 503.

## Trial length

A trial lasts 14 days by the calendar and allows 112 hours of use, whichever runs out first. The app
counts use only while its window is in front and the PC has been used in the last 5 minutes. To change
both, set these in `wrangler.toml` `[vars]`:

```toml
TRIAL_DAYS = "2"   # calendar days; decimals allowed, at most 365
TRIAL_HOURS = "8"  # hours of use; decimals allowed ("0.25" is 15 minutes), at most 8760
```

A value that is not a positive number is ignored: trials keep 14 days and 112 hours, and the admin page
says which setting is wrong. The days apply to trials started
after the change. The hours apply to every trial at its next check-in, because the limit is signed into the
licence each time.

Changing a licence to full and back to a trial on `/admin` starts a new trial with all its days and hours.
Hours used before it are kept on record but not counted against it.

### Trying a short trial

Use a separate worker and database, so real testers keep the full trial:

1. Copy `wrangler.toml.example` to `wrangler.trial-test.toml` (not committed). Set `name` and
   `database_name` to `modulus-licence-trial-test`, set `TRIAL_DAYS` and `TRIAL_HOURS`, and leave Paddle
   out.
2. Follow the deploy steps above with `--config wrangler.trial-test.toml` on every `wrangler` command and
   its own signing key pair, with a `SIGNING_KID` such as `trial-test-1`.
3. Build the desktop app with `PM_CHANNEL=beta`, `PM_LICENSING=enforce`, `PM_LICENCE_SERVICE_URL` set to
   that worker, and `PM_LICENCE_PUBLIC_KEYS` holding its public key. That build trusts only the test
   worker, so never ship it as a release.
4. Try it on your own PC first with `TRIAL_HOURS = "0.25"`, then set the real test value and deploy again.

## Selling through Paddle

`/buy` takes the payment in Paddle's checkout. Paddle then calls `/v1/paddle/webhook`, and the service
emails the buyer one licence code per PC (ADR-0100). Set it up in the Paddle **sandbox** first, with its own
worker and D1 database, then repeat the steps in the live account.

1. Catalog: create the product with up to three prices: one-off, monthly and yearly. Allow a quantity of
   1 to 100 on each. Put the `pri_` IDs in `PADDLE_PRICES`.
2. Developer tools > Authentication: create a client-side token (`PADDLE_CLIENT_TOKEN`) and an API key with
   only `customer.read` and `subscription.read`.
3. Developer tools > Notifications: add the destination `https://<worker>/v1/paddle/webhook` with the events
   `transaction.completed`, `adjustment.created`, `adjustment.updated` and every `subscription.*` event.
4. Checkout settings: set the default payment link to `https://<worker>/buy`. In the live account the
   domain must be approved by Paddle first.
5. Set `PADDLE_ENVIRONMENT` and store the secrets:

   ```bash
   npx wrangler secret put PADDLE_API_KEY
   npx wrangler secret put PADDLE_WEBHOOK_SECRET
   npx wrangler secret put PURCHASE_CODE_KEY
   ```

   `PURCHASE_CODE_KEY` is 32 or more random characters (`openssl rand -base64 32`). Licence codes are derived
   from it: keep a copy in the password manager and never change it after the first sale, or codes can no
   longer be emailed again.

6. Apply the migrations, then deploy. When a selling setting is missing or wrong, only selling stops:
   `/buy` and the webhook answer 503 and the admin page names the setting. Trials, activations and
   check-ins go on, so `/health` still answers 200; it adds `"selling":"unavailable"`.

Paddle does not retry for ever. A live notification is tried up to 60 times over about two days, a sandbox
one 3 times within about two minutes; then it is marked failed and has to be replayed from Paddle
([Paddle's retry rules](https://developer.paddle.com/webhooks/respond-to-webhooks)). A renewal left that
way ends a paying subscriber's licence a week after the paid period. So after every change to these
settings, and after the first sale, check Paddle's notification log for failures, replay them, and watch
`npx wrangler tail` for `selling_unavailable`, `paddle_signature_refused` and `internal_error`.
`/health` does not cover selling: a wrong API key or webhook secret is not seen there.

The desktop app's Licence window opens `/buy`, so set Paddle up before shipping a build that enforces
licensing. A buyer who lost the email: open `/admin` and enter the `txn_` or `sub_` ID shown in Paddle.

## Changing a price

A price in Paddle cannot be replaced for people already paying it: they keep their old `pri_` ID. So add
the new ID in front and keep every earlier one, as a list per plan:

```toml
PADDLE_PRICES = '{"perpetual":"pri_...","monthly":["pri_new...","pri_old..."]}'
```

The first ID is the one `/buy` sells; the others are still honoured. Archive the old price in Paddle, so
that no new checkout can use it. Keep its ID here while anyone subscribes to it, and a one-off ID until its
last payments have been delivered. A plan that is no longer sold stays listed for the same reason.

If an ID is missing, subscriptions on it keep their PCs and still follow their state and end date, but PCs
added or removed in Paddle are not applied, and the first payment of a new buyer on it gets no code. The
same holds for a subscription moved to another product: cancel it in Paddle to end its PCs. An add-on on an
unlisted price also stops PCs being removed. Each such event is logged as `paddle_unlisted_price`
(`npx wrangler tail`).

After adding a missing ID, replay that buyer's `transaction.completed` notification in Paddle: their codes
are sent then. Otherwise a subscriber waits until the next renewal, and a one-off buyer gets none. Such a
payment is still answered with 200. Asking Paddle to retry instead would also retry every sale of anything
else on the same Paddle account, and bury the real failures among them.

## Rotating the signing key

`PROOF_KEY` must be set first. Generate a new pair, add the new public key to the app under a new kid and
ship that release. Once installs have it, set `SIGNING_KID` and `SIGNING_KEY_PKCS8` to the new pair, and put
the old private key in the `RETIRED_SIGNING_KEYS_PKCS8` secret (comma separated if there are several). The
service then still accepts a PC that has not checked in since `PROOF_KEY` was set, and gives it a new
licence. Keep the old public key in every later release: a licence that needs no check-in is never signed
again.

`PROOF_KEY` itself cannot be replaced: once PCs have checked in, a changed or removed one refuses them. If
it leaks, whoever also knows a licence's ID and PC hash can forge that PC's check-ins, feedback and consent,
though not a licence. There is no way to retire it yet.

If the old private key has leaked, do not list it as retired. PCs that have not checked in since
`PROOF_KEY` was set must then enter their code again; a trial cannot.

## Turning on the proof key

1. Deploy this version without `PROOF_KEY` and check that PCs still check in. Up to here
   `npx wrangler rollback` is safe.
2. Run `npx wrangler secret put PROOF_KEY`. From now on do not go back to a version without the secret or
   without this code: PCs that checked in meanwhile would be refused until it is deployed again.

## Admin page

Open `/admin` on the worker and sign in with the admin password (`ADMIN_TOKEN`, or `ADMIN_READ_TOKEN` to
look only). The password is kept only while the page is open. The page lists every licence, with filters
and a search; **Details** shows a licence's activation history, feedback and consents, and can change it
to free or full, or start a trial on a PC that holds a full or free licence that was not bought, after its
licence ID has been typed. The logo and font are in `public/`, so the worker's config needs the `[assets]` part of
`wrangler.toml.example`. It also makes new codes and emails a purchase's codes again.

## Mail

Codes go out through Resend by default. Set `MAIL_ENDPOINT` (https only) to use another provider with the
same request shape.

## Tests

`npx vitest run services/licence` runs the service tests against the in-memory store.
