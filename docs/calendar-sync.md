# Running calendar sync

How calendar sync is switched on and kept running. The design is in
[ADR-0086](adr/ADR-0086-calendar-sync.md).

## Desktop edition

Nothing to schedule. The app makes its own key, syncs when it starts, every 5 minutes while it is
open, and after a to-do is saved.

iCloud works in every build. Google and Outlook need a registration each, made once in the business's
name, and their values built into the release. While a value is missing, that calendar's Connect
button stays greyed out.

### Google

In the [Google Cloud console](https://console.cloud.google.com/), in one project:

1. Enable the **Google Calendar API**.
2. Set up the consent screen for **External** users, with the privacy policy page. Add the scopes
   `https://www.googleapis.com/auth/calendar.app.created`, `openid` and `email`.
3. While its publishing status is **Testing**, add each tester's Google account as a test user. Google
   then ends every sign-in after 7 days, and the person has to connect again. Publish and verify the
   app before customers use it.
4. Create an OAuth client of type **Desktop app**. It asks for no redirect address: Google accepts
   `http://127.0.0.1` with any port. Keep its client ID and client secret.

Google's documentation marks the client secret as optional for desktop apps, but developers report
that its sign-in service refuses a Desktop app client without one, so set it. Google does not treat
this secret as confidential: it ships inside the installer, where anyone can read it. PKCE is what
protects the sign-in. It still never goes into the repository. Do not reuse the server edition's
client or secret here.

### Outlook

In the [Microsoft Entra admin center](https://entra.microsoft.com/), under App registrations:

1. Register an app for **accounts in any organizational directory and personal Microsoft accounts**.
2. Under Authentication, add the platform **Mobile and desktop applications** with the redirect
   address `http://localhost/callback`, exactly and without a port. Do not add it under Web or
   Single-page application: those sign-ins need a secret or a browser page.
3. Under API permissions, add the delegated Microsoft Graph permissions `Calendars.ReadWrite` and
   `offline_access`.
4. Keep the Application (client) ID. The desktop edition has no Microsoft secret; do not make one.

The address says `localhost` because Microsoft ignores the port only for that name. The app uses port
47613, or another free one when a program on the PC holds it, and `http://127.0.0.1` would then be
refused.

### Building them in

Set these in the `desktop-release` environment on GitHub:

| Name | Kind | Value |
|---|---|---|
| `PM_CALENDAR_GOOGLE_CLIENT_ID` | variable | Google client ID, ending in `.apps.googleusercontent.com` |
| `PM_CALENDAR_GOOGLE_CLIENT_SECRET` | secret | The same Google client's secret |
| `PM_CALENDAR_MICROSOFT_CLIENT_ID` | variable | Microsoft Application (client) ID |

For a local build, set the same names in the shell that runs `npm run electron:build`. The build
stops on a value of the wrong shape, and prints which calendars are on. An installed app gets a
changed value only with its next update. People connected with the old client then connect again.

## Server edition

1. Set `CALENDAR_TOKEN_KEY` (`openssl rand -base64 32`). It seals the saved sign-ins. Without it calendar
   sync is off. Keep it safe: with another key every person has to connect again.
2. Set the Google and Microsoft client IDs, and secrets, for the providers you offer. iCloud needs none.
   These are **web** clients, separate from the desktop edition's, with the redirect address
   `<AUTH_URL>/api/calendar-sync/callback`.
3. Set `CALENDAR_SYNC_DISPATCH_TOKEN` (`openssl rand -base64 32`, at least 32 characters).
4. Have a scheduler call the sync every 5 minutes.

`docker-compose.yml` passes all of these from `.env` to the app.

**The scheduler is not part of the app.** Without step 4 a calendar is synced only when its owner
saves a to-do or presses "Sync now", and a move made in Google, Outlook or iCloud waits until then.

On a Linux host, put the token where only the scheduler's user can read it:

```sh
# /etc/modulus/calendar-sync.curl, chmod 600
header = "Authorization: Bearer <CALENDAR_SYNC_DISPATCH_TOKEN>"
```

and add one line to that user's crontab:

```cron
*/5 * * * * curl --silent --show-error --fail-with-body --max-time 280 --config /etc/modulus/calendar-sync.curl --request POST http://127.0.0.1:3000/api/internal/calendar-sync/run
```

The token is in a file so that it does not show in the process list.

### What the call answers

| Answer | Meaning |
|---|---|
| 200 with counts | `attempted`, `synced`, `partial`, `reconnect`, `notSetUp`, `failed` |
| 200 `{"skipped":"read-only"}` | The licence is read-only, so nothing was synced |
| 401 or 429 | Wrong token, or too many wrong tokens |
| 409 | The last run is still going; the next call carries on |
| 500 with a reference | The run stopped; find the reference in the app's log |
| 503 | `CALENDAR_TOKEN_KEY` or `CALENDAR_SYNC_DISPATCH_TOKEN` is missing |

### Watching it

Each run writes one line, `[calendar-sync] background run`, with the same counts and how long it took.
Each failed connection writes its own line with its number and the reason, never a name, address
or token.

- No such line for 15 minutes: the scheduler is not calling.
- `failed` close to `attempted` on several runs: a provider is down, or the server cannot reach it.
- `notSetUp` above zero: people are connected to a provider whose client ID is missing.

## When one person's calendar stops

After three failed syncs in a row the connection's status becomes `error`, and Settings tells its
owner that sync keeps failing and when it last worked. It is still tried on every run, and the first
sync that works clears it. A refused sign-in is different: its status is `reconnect`, it is not tried
again, and Settings asks the owner to connect again.
