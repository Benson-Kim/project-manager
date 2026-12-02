# ADR-0077: "Today" is the Viewer's Day, Not the Server's

- Status: Accepted
- Date: 2026-12-01
- Modules: `lib` (`local-time`, `viewer-day`), `todo-items` (calendar, planner, repository), `financials`, app shell

## 1. Context

Every screen that asks "what day is it now" derived it from the server clock in UTC:
`new Date().toISOString().slice(0, 10)`. That is the server's day, not the viewer's.

A client in Canada (UTC-5) opened the calendar on 27 November at 19:11 local. The server was
already on the 28th, so the purple "today" ring sat on the 28th, the 27th was treated as past, and
he could not add a to-do on his own date. The same derivation decided the default month
(`?month=` absent), the planner window, a series' next open occurrence in the list, and the
"generated on" date on the financial and requirement PDFs — so screens could also disagree with
each other across a midnight boundary.

Dates the user **types** (start date, due date, alert day) were never affected: they are stored and
compared as plain `YYYY-MM-DD` wall-clock values and must keep working exactly as before.

## 2. Decision

1. **The calendar day is the viewer's local day.** "Today", "past", "the month to open" and
   "the next open occurrence" are all read in the viewer's time zone.
2. **The viewer's zone travels in a cookie.** The app shell (`ViewerTimeZone`, mounted in
   `src/app/(app)/layout.tsx`) writes the browser's IANA zone
   (`Intl.DateTimeFormat().resolvedOptions().timeZone`, via the existing `resolveTimeZone`) to a
   `viewer-tz` cookie, `SameSite=Lax`, path `/`, one year, and re-renders once when the value
   changes. It writes nothing when it has not changed, so there is no refresh loop; travel and DST
   correct themselves on the next load.
3. **The cookie is untrusted input.** `parseViewerTimeZone` accepts it only if it matches
   `^[A-Za-z0-9_+\-/]{1,64}$` *and* the runtime knows it (`isValidTimeZone`). Anything else is
   treated as absent. It is a display rule only: it never reaches a query, a path or a permission.
4. **One reader.** `viewerToday()` (`src/lib/viewer-day.ts`) is the only place a screen asks for
   the current day. It falls back to the server's UTC day — the first request of a new browser has
   no cookie yet, and that single render is then corrected by the refresh in (2).
5. **The clock is injected, never read deep in the stack** (engineering-standards non-negotiable
   12). `loadTodoCalendar` and `loadTodoPlanner` now take `today` as a **required** parameter, so a
   future screen cannot silently fall back to UTC; `listTodoItems` takes it as `filters.today`.
   `calendar.ts` was already correct — it has always taken `today` as a parameter.
6. **A date the user typed is never shifted.** `?month=`, `?day=`, start/due/alert dates and every
   stored `YYYY-MM-DD` keep their meaning. Only "what day is it now" moved.

## 3. Consequences

- Without JavaScript, or on the very first request, a viewer sees the UTC day for one render. That
  is the old behaviour, not a new failure, and it corrects itself immediately.
- The cookie is per browser, not per user: two people sharing a browser share a zone. That is what
  the zone describes — the machine — so it is correct.
- A page left open across local midnight still shows the day it was rendered on. Re-rendering on a
  timer was rejected as not worth the churn; a navigation or refresh corrects it.
- A server-side job with no request (the alert dispatcher) keeps using the organisation zone from
  `wallClockInZone`, which ADR for alerts already settled. This ADR is about rendered screens.

## 4. Alternatives considered

- **Render the ring and the past/future test in the client only.** Fixes the ring, but not the
  default month, not the "ended before today" filter and not the PDFs — the client's complaint was
  that he could not *add* a to-do on his day, which is a server-rendered decision.
- **A per-user time-zone preference in the database.** More state to keep correct, and wrong for a
  user who travels. The browser already knows, and `resolveTimeZone` already supports an override
  if a preference is ever wanted on top.
- **Send the local date instead of the zone.** It goes stale at midnight; the zone does not.

## 5. Tests

`src/lib/tests/viewer-day.test.ts`: a viewer at UTC-5 on the evening the client hit it, a viewer at
UTC+3 after local midnight (the dev machine's own zone, which a UTC-5-only or Nairobi-only test
would not catch), the UTC fallback, the default month at a month boundary, a typed month left
alone, and the cookie's input validation.
