# ADR-0101: Getting back in without the administrator password

- Status: Proposed
- Date: 2026-12-30
- Module: desktop (first start, sign-in page). Changes the "no password reset" rule in DESKTOP.md

## Context

The desktop app makes the first administrator password on the PC and showed it once, in a box that
Enter or Esc closed. The first client to install the beta lost it that way (2026-12-30), and the only
way back was a command typed into PowerShell. People close boxes unread, PCs lose power, and passwords
get lost months later, so no single step can be relied on.

## Decision

1. **Until somebody signs in, every start makes a new password and shows it.** The earlier one stops
   working. This needs all three: `admin` is the only account ever made and still has to change its
   password, no sign-in or password change is in the audit log, and no lost password was replaced.
   Such a database holds nobody's work, and a first start already shows the password to whoever is
   there. `MustChangePassword` alone is not enough: it is also set after a reset on a PC full of data.
2. **The box ends only on "Yes, I have saved it".** Enter, Esc and the close button lead back to the
   password.
3. **The sign-in page has "Lost the administrator password?"** in the desktop app only. After a
   confirmation, Windows asks for administrator approval; then `admin` gets a new password, must change
   it, is signed out everywhere, and its calendar links are turned off. It is in the audit log as
   `ResetAdminPassword`. The page can only ask: it cannot name an account and never gets the password.
4. **The approval step changes nothing.** `provision.ps1 -ApprovalOnly` runs from the checked,
   administrator-only copy like every elevated step, writes one log line and ends.
5. **The tray still offers nothing about passwords.** People stuck at sign-in look at the sign-in page.

## Consequences

- Whoever can approve a Windows administrator prompt on the PC can become the Modulus administrator.
  They could already do so through the database, so this gives them nothing new. A standard Windows user
  cannot use the link without such a person.
- The approval is a check in the app, not in the database. A Windows user approved to read
  `machine.json` already holds the database login (ADR-0080), so this does not protect against one who
  goes around the app.
- If `admin` was renamed, recovery makes a new `admin` account and leaves the renamed one alone.
- The server edition is unchanged: it uses the runbook in SECURITY.md.
