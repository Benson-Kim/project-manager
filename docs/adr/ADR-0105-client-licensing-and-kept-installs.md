# ADR-0105: Licence checking in the normal app, and installations kept from before it

- Status: Proposed
- Date: 2026-12-31
- Replaces: ADR-0068 section 8 (only beta builds enforce) and the client-channel part of
  ADR-0076 decision 5
- Migration: 168 (`app.LicenceKept`)

## Context

Only beta builds check a licence, so the normal app, which is also the website download, never
expires. When the normal app starts to check, an installation that is already in use holds no
licence and would become view-and-export only.

## Decision

### 1. An installation in use before the first checking version keeps full use

"In use" is a database with an account and no licence ever written to it. Only a checking build
writes one, so beta and trial databases do not count. The record is the one-row table
`app.LicenceKept`, written under that rule by two writers:

- its migration, for every database that already has an account when it is upgraded or restored;
  migrations run before the first administrator is made, so a new installation gets nothing;
- every build that does not check its licence, at each start once the administrator account
  exists, so that installing or going back to such a release before checking starts still counts.
  It writes nothing while this Windows user's `licence.bin` holds a licence.

A checking build never makes the mark. Beta builds ignore it.

A second copy is kept in `licence.bin` with the PC's hashed id. Either copy restores the other: the
database applies its own rule to what is written back, so a database that holds a licence is not
marked from a file.

### 2. Order of judgement, the same in the desktop app and the web server

A full or free licence in force, then kept, then the trial and everything else. The desktop passes
`PM_LICENCE_KEPT` to the web server, always set by the app, empty when not kept. A mark that cannot
be read counts as kept for that run only and is never saved. Where licensing cannot start (the PC
id cannot be read, or an error), the mark still counts.

A kept installation shows no badge and no trial form, and can still enter a licence code. While
that licence is in force the screens follow it. When it ends the installation is kept again, and
updates are offered to it whatever the licence covers, so buying never leaves it worse off.

### 3. After a restore

The mark is read again before the web server starts. After a restore whose schema upgrade did not
finish, no licence row is written until Modulus restarts: the upgrade's next run would find the
row and leave the database unmarked.

### 4. Turning checking on is a reviewed commit

`scripts/desktop/release-licensing.json` says `{"client":"off"}`. A normal build checks licences
only when that file says `enforce`, `PM_LICENSING` is `enforce`, the public keys are set and the
service address is a real https address. Any disagreement stops the build, and the release run
fails before it builds. Beta builds always check. The result is fixed in the bundle, so an
unreadable `package.json` does not turn checking off.

Going back is a higher version built with the file and the variable both off. It marks the
databases in use that never held a licence, and leaves trial databases unmarked.

## Consequences

**The mark is not signed.** It is a row in the customer's own database and a field in a file
sealed only to their Windows account. Whoever can write either gets full use. The web server's
login cannot: the table has no grant and both procedures are in the `internal` schema. A PC that
was never given that separate login runs the web server with the desktop's.

Accepted, none needing SQL administrator rights:

- The desktop's database password is in the machine configuration, which the Windows users of
  Modulus can read, and that login owns the database. With an SQL tool they can add the row.
- Installing an older release, or one with checking off, before any licence was written.
- Restoring a kept customer's backup, or one's own from before checking started.
- A beta database that never held a licence is marked, and keeps full use in the normal app.
- Editing `licence.bin` with the Windows account's own data protection.
- Breaking the read of the mark gives full use for that run.

The older installers already give unlimited use.

An installation in use can still find itself unmarked when both the database and `licence.bin` are
lost, or when its data held a licence (a move from the beta). It restores a backup or enters a
code. Known customers should be sent a code before checking starts.

While no licence row may be written (decision 3), the web server does not see new check-ins, so a
trial may be asked to connect until Modulus restarts.
