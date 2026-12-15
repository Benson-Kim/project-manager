# Running calendar sync

How calendar sync is switched on and kept running. The design is in
[ADR-0086](adr/ADR-0086-calendar-sync.md).

## Desktop edition

Nothing to schedule. The app makes its own key, syncs when it starts, every 5 minutes while it is
open, and after a to-do is saved.

## Server edition

1. Set `CALENDAR_TOKEN_KEY` (`openssl rand -base64 32`). It seals the saved sign-ins. Without it calendar
   sync is off. Keep it safe: with another key every person has to connect again.
2. Set the Google and Microsoft client IDs, and secrets, for the providers you offer. iCloud needs none.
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
