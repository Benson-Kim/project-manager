# ADR-0086: Calendar Sync with Google, Outlook and Phone Calendars

- Status: Accepted (USER approved 2026-12-10); amended 2026-12-15, 2026-12-16 and 2026-12-31, see
  sections 5, 6, 7 and 8
- Date: 2026-12-10
- Modules: `todo-items`, `calendar-sync` (new), `settings`, desktop shell
- Builds on: ADR-0021, ADR-0032, ADR-0059, ADR-0077, ADR-0080, ADR-0089

## 1. Context

The client wants their to-dos in the calendars they already use: Google Calendar, Outlook, and the
calendar on their phone, both ways.

Facts that shape the design:

- **The desktop edition cannot be reached from outside the PC.** Next listens on `127.0.0.1` on a
  random port behind a per-launch token (ADR-0032, `electron/next-bootstrap.ts`). A phone, or
  Google, can never call it. Any sync from the desktop has to be the app calling out.
- **The server edition** is reachable at the office's own URL (`AUTH_URL`) behind its TLS proxy.
- **Phones already sync Google and Outlook.** An iPhone or Android phone signed in to the same
  Google or Microsoft account shows those calendars in its built-in calendar app. Getting events
  into Google or Outlook therefore puts them on the phone too.
- **Nothing in the app speaks OAuth, Google APIs, Microsoft Graph or iCalendar today**, and there
  is no general helper for encrypting secrets at rest.
- **Our repeats are expanded in TypeScript (ADR-0059)**, with moved and skipped occurrences
  stored per occurrence. Translating that faithfully into RRULE + exceptions is possible but brittle.

## 2. Decision

### 2.1 Three ways in, in order of build

1. **Download .ics** (both editions): "Add to calendar" on a to-do, and "Export calendar" on the
   calendar for the visible window. Works with every calendar app, no account, one-way, a snapshot.
2. **Subscription link** (server edition only): each user can create a private feed URL,
   `https://<AUTH_URL>/calendar/feed/<token>.ics`, to paste into Google, Outlook or Apple Calendar
   ("subscribe from URL"). Read-only; those services refresh it on their own schedule (Google can
   take up to a day). The token is 32 random bytes, stored only as a SHA-256 hash, shown once, and
   revocable; the feed answers with the to-dos that user may see, as `usp_TodoItem_List` decides.
   The desktop edition does not offer it, since nothing outside the PC can fetch it. A project's own
   link it does offer, to calendar apps on the same PC (ADR-0091, amendment 2026-12-17).
3. **Connected account** (both editions): "Connect Google" / "Connect Outlook" / "Connect iCloud"
   in Settings. This is the two-way sync, described below.

### 2.2 Connecting an account

- OAuth 2.0 authorization code with PKCE. On the desktop, the system browser opens the provider's
  sign-in page and returns to a loopback redirect (`http://127.0.0.1:<port>/callback`, or
  `http://localhost:<port>/callback` for Microsoft, section 6) that the
  Electron main process listens on for that sign-in only; on the server edition, a normal redirect
  to `<AUTH_URL>/api/calendar-sync/callback`. The user signs in on Google's or Microsoft's own page;
  the app never sees the password.
- Scopes, the narrowest that do the job: Google — manage a calendar the app creates
  (`calendar.app.created`), plus `openid` and `email` to show which account is connected; Microsoft
  Graph — `Calendars.ReadWrite` and `offline_access`.
- The app writes into **its own calendar** ("Modulus to-dos") in the account, created on connect.
  The person can colour it, hide it, or remove it without touching their own events.
- The refresh token is encrypted with AES-256-GCM before it reaches the database. The key is: on
  the desktop, a random key sealed with Electron `safeStorage` (DPAPI) in the user's profile and
  handed to Next at launch like the other secrets; on the server, `CALENDAR_TOKEN_KEY` from the
  environment. Disconnecting revokes the token at the provider, where it offers that, and removes
  our copy; the connection itself is kept (section 7).

### 2.3 What goes out

- A to-do placed on the planner → a timed event at its slot.
- A to-do with a due date and no slot → an all-day event on the due date.
- A repeating to-do → one event per occurrence for the next 90 days, from our own expansion, each
  linked to (TodoItemId, OccursAt). No RRULE: moved and skipped occurrences come through exactly.
- Time off (ADR-0089) → all-day "out" events, if the person turns that on. Not built (section 5).
- Completed and cancelled to-dos are removed from the calendar.
- The event's title is the to-do's; the description holds the project and, on the server
  edition, a link back. The desktop edition sends no link (section 5). Notes are not sent.

Only to-dos the person is assigned to or created are sent, never everything they can see.

### 2.4 What comes back (the "two-way" part)

- **Moving** an app event in Google or Outlook moves the to-do: its planner slot, or its due date for
  an all-day event, or that one occurrence for a repeat. It goes through the same update procs as
  the app, with their access and RowVer checks.
- **Deleting** an app event takes the to-do off the planner (or clears that occurrence's slot); it
  never deletes the to-do.
- **Renaming** is ignored and overwritten on the next push: the app owns the title.
- **The person's own events** are read as free/busy only, and shown as grey "busy" blocks on the
  planner so a to-do is not placed on top of a meeting. They are never copied into the app. Not
  built (section 5): today the app does not read them at all.
- When both sides changed since the last sync, the app's change wins and Settings shows "Moved
  back: changed in both places" after "Sync now".

### 2.5 How often

No webhooks: Google and Microsoft cannot reach the desktop. The app syncs on start, every 5 minutes
while open, and at once after a to-do it sends is saved. It uses each provider's incremental change
token (Google `syncToken`, Graph delta), so a quiet sync is one small request. On the server
edition, the same job runs for every connected user, as the push alerts' dispatcher does.

### 2.6 Storage

- `app.CalendarConnection`: UserId, Provider (`google` | `microsoft` | `icloud`),
  AccountEmail, EncryptedRefreshToken (for iCloud, the app-specific password), CalendarId, TimeZone,
  SyncToken, LastSyncUtc, LastAttemptUtc, FailedAttempts, Status, LastError.
- `app.CalendarEventLink`: ConnectionId, TodoItemId, OccursAt (NULL for a one-off), ExternalEventId,
  ETag, PushedHash (what was last sent), so an unchanged to-do is not re-sent.
- `app.CalendarFeedToken`: UserId, TokenHash, TimeZone, CreatedAtUtc, LastUsedAtUtc, RevokedAtUtc.

All through stored procedures; a person reads and changes only their own rows.

### 2.7 What has to be registered (outside this repository)

- A Google Cloud project with the Calendar API enabled and OAuth clients (Desktop and Web), plus the
  consent screen. Google reviews ("verifies") apps that ask for calendar scopes; until then, sign-in
  is limited to 100 named test users and shows an "unverified app" warning.
- A Microsoft Entra app registration (multi-tenant + personal accounts), with the redirect URIs.
- A privacy policy page, which both providers require.

These are accounts in the business's name; the client IDs are built into the release like
`LICENCE_SERVICE_URL`.

## 3. Consequences

- Phones get the to-dos through the Google or Outlook account they already have; there is no phone
  app to build or maintain.
- The desktop edition gains outbound calls to `oauth2.googleapis.com`, `www.googleapis.com`,
  `login.microsoftonline.com`, `graph.microsoft.com` and `*.icloud.com`, only when the person
  connects.
- Until Google verification is done, Google sync works for up to 100 named testers; Outlook sync and
  .ics work for everyone.
- An Apple iCloud calendar is reached through a connected account (section 5), .ics, or the
  subscription link (server edition).

## 4. Alternatives Rejected

- **Writing into the person's main calendar.** Mixing app events with their own makes removal and
  clean-up risky; a dedicated calendar can be hidden or deleted in one step.
- **RRULE for repeats.** Our moved and skipped occurrences would need EXDATE and override events
  kept in step on every change; per-occurrence events are simpler and exact over a 90-day window.
- **Importing the person's own events as to-dos.** Floods the to-do list; free/busy gives the
  planner what it needs.
- **A cloud relay so the desktop can offer a subscription link.** It would put every user's to-dos
  on a server we run; the connected account gets them to the phone without that.
- **CalDAV (iCloud) two-way.** App-specific passwords and a much larger protocol, for one provider.
  Reversed by section 5.

## 5. Amendment 2026-12-15: iCloud, and what is not built

**iCloud is a connected account** (USER, 2026-12-11: "Yes, include iCloud"). iPhone users who keep
their calendar in iCloud would otherwise have no two-way sync on the desktop edition.

- Apple has no OAuth for calendars. The person makes an app-specific password in their Apple account
  and enters it with their Apple ID. It is checked with Apple before it is stored.
- The password is kept like a refresh token: sealed with AES-256-GCM, bound to the user and the
  provider, and never sent back to the browser. It can be opened by the app, so it carries more risk
  than a Google or Microsoft token: it has no narrow scope. The person ends it at Apple at any time.
- Apple offers no way for the app to withdraw the password. Disconnecting deletes our copy; the
  person removes the password in their Apple account. Microsoft offers no such call either, so only
  Google access is withdrawn at the provider.
- Requests go only to `https` addresses on `icloud.com`, and redirects are followed by hand under
  the same rule. Connecting is limited to five tries a minute per person.
- It needs no registration, so it is the one account a release without client IDs can connect.

**A sync that keeps failing says so.** Three failures in a row turn the connection's status from `active`
to `error`, and Settings shows it with the time of the last sync that worked. It is still tried, and
the first success clears it. `reconnect` is kept for a refused sign-in, which is not tried again. The
server edition's schedule and what to watch are in [calendar-sync.md](../calendar-sync.md).

**A sync cut short leaves no duplicates.** Each event is made under a name worked out from the calendar,
the to-do and the occurrence, so asking for it again finds the one already there: an event id in
Google, a file name in iCloud, and a hidden property in Outlook, which chooses its own ids. Links are
saved every 20 events, and a new calendar is stored before anything is written to it. A to-do that is
deleted while a sync runs loses only its own link. A run that gets nothing done counts as a failed try.

**A full read looks for deletions itself.** It lists what is there and names nothing that was deleted,
and Outlook's first sync of each day is one. Any event that should be there and was not listed is
asked for by its id. One that is there but cannot be read is left alone.

**Past events.** The event of an overdue to-do stays in the calendar until the to-do is finished or
deleted, and moving it there moves the to-do. Events of past occurrences stay as history, but their
links are dropped once they leave the window, so a to-do that repeats hourly does not add links forever.

**What time a file means.** The app stores wall-clock times with no zone. Every calendar file, here and
for a project ([ADR-0091](ADR-0091-search-index-calendar-feeds-and-escalations.md)), writes them as UTC
instants. A download uses the zone of the person downloading it. A subscription link uses the zone its
maker's browser reported when they made it, kept with the link, and "today" is the day in that zone. A
link from before this uses the server's zone (`ORGANISATION_TIME_ZONE`, or the computer's own);
making a new link fixes it. Someone who moves to another zone makes a new link.

**One way to answer a link.** A person's link and a project's link share the token, the file writer and
the answers: 60 reads a minute per address, counted before the link is looked up; the same 404 for
every link that does not work; 503 with `Retry-After` when the database fails. Making a link and
turning it off are audited. The two tables and addresses stay separate, because one opens a person's
to-dos and the other a project, and links already in use must keep working.

**Not built yet.** None of these is asked for, stored or claimed in the app until it is:

- Busy blocks on the planner. The Google free/busy permission is not requested; it is added with the
  feature, and people who connected before then connect again to grant it.
- Time off as "out" events.
- The `modulus://todo/<id>` link back on the desktop edition.

## 6. Amendment 2026-12-16: the desktop edition's clients and redirect addresses

**Built into the release.** The Google and Microsoft client IDs come from the release settings and are
bundled into the main process, like the licence service's address. A release without an ID keeps that
calendar's button greyed out.

**Google's client secret is bundled too.** Google issues one to desktop apps, calls it optional, and
says such apps cannot keep it confidential; developers report that sign-ins without it are refused. It
comes from a build secret and is never committed. Anyone can read it in the installer, so nothing
relies on it: PKCE and the state protect the sign-in. It is the one secret the staging step of the
release job is given, and the build drops it before starting any other program.

**Microsoft comes back to `localhost`.** The port can change between runs, and Microsoft ignores it only
for `localhost`; Google documents `127.0.0.1` with any port. The app still listens on `127.0.0.1` only,
and takes a reply only at the name its sign-in used. A port that another program holds on `::1` is
passed over, since a browser may try that address first.

What to register is in [calendar-sync.md](../calendar-sync.md).

## 7. Amendment 2026-12-31: what Disconnect keeps

Deleting the row also deleted the event links, so connecting the same account again made every event
a second time. Disconnect now ends the sign-in and keeps what is needed to find those events.

- **Removed:** the stored token or app-specific password, the change token, the last error, the hash of
  the client ID, and the account's readable address.
- **Kept:** the row, with status `disconnected`, the provider, the app calendar's ID, the time zone, the
  event links, and keyed hashes of the Google account ID and of the address. The hashes need the token
  key, so the database alone cannot confirm a guessed address. A row from before this amendment that
  was replaced by another account without a matching hash keeps its address.
- **For how long:** without expiry while the account is active (section 8). Connecting the same
  account again takes the row back into use; a different calendar for it drops the old links. Audit
  entries keep the address, as before.

Each account of a provider has its own row, and at most one of a person's rows per provider is not
disconnected. Nothing reads a disconnected row as a connection. After reconnecting, the app's version
wins, as after a restore, with the same limit for overdue to-dos
([calendar-sync.md](../calendar-sync.md), "Connecting again").

## 8. Amendment 2026-12-31: accounts that are turned off

Deactivating an account deletes all of its connections, disconnected ones too, with their sign-ins,
account hashes and event links. Events already in the calendar stay. Access is not revoked at the
provider: a revoke would end other sign-ins of the same calendar account, and the database cannot
call the provider. Signing in is refused for an inactive account.

A password change or reset keeps calendars connected; the accepted risk is that someone who knew the
password may have connected a calendar, which deactivating the account removes.
