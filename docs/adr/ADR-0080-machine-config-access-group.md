# ADR-0080: The Desktop Credential File Is Readable Only by a Dedicated Windows Group

- Status: Proposed
- Date: 2026-12-02
- Modules: `electron` (`setup/provision.ps1`, `machine-config.ts`, `sql-service.ts`, `user-sid.ts`,
  `user-settings.ts`, `main.ts`)

## 1. Context

`%ProgramData%\Modulus\machine.json` (beta: `Modulus Beta`) holds the SQL login passwords of the
desktop edition and the secret that signs sessions. Provisioning gave it an access entry for the built-in
`Users` group (`S-1-5-32-545`) so that every standard Windows account on the PC could start the app
without elevation. That entry made the file readable by every local user: any account on a shared PC could
read the passwords and the signing secret and act as the application, outside its authorization checks.

Three constraints shape the fix:

- Clients are standard Windows users without local administrator rights. Start-up must never need
  elevation, and anything that does need it must degrade, never block.
- The file is written by an elevated process, and `schemaVersion` stays 1 so that an older app on the same
  PC keeps reading it.
- A file that was ever readable by everyone may already have been copied. Narrowing the access list does
  not take the secrets back.

## 2. Decision

`machine.json` is readable only by SYSTEM, Administrators and one dedicated local group: `Modulus Users`
(beta: `Modulus Beta Users`). The user who installs is approved into the group; every other Windows user on
the PC is approved once, with one administrator prompt.

1. **Group through ADSI.** The group is created and filled through `WinNT://.` (`Create`, `SetInfo`, an
   existence check for idempotence), not through the `*-LocalGroupMember` cmdlets, whose member-by-SID
   parsing is unreliable.
2. **Direct entry for the approved user.** A new group membership never reaches a logon token that was
   already issued, so the approved user would stay locked out until they signed out of Windows. Their own
   SID therefore also gets a read entry on the file, in the same write. It lasts for the lifetime of the
   file; the group is the lasting grant.
3. **Restrictive before secret.** The file is created through a stream opened with `CreateNew`, no sharing
   and the right to change permissions. The access list is applied (protected, owner Administrators,
   SYSTEM and Administrators full control, group read and execute, no `Users`) before the first secret byte
   is written, then the file is moved into place.
4. **Only an ordinary account can be approved.** `-ApproveUserSid` accepts one SID of the form
   `S-1-5-21-a-b-c-rid` with a RID of 1000 or more. Everyone, Users, Authenticated Users, Interactive,
   Guests, Local, Administrators and every built-in or domain-group RID are refused. The same rule exists
   in PowerShell (`Assert-ApprovableSid`) and in TypeScript (`isApprovableUserSid`); the elevated call
   validates again before it builds the command line.
5. **Every repair names the user.** Repair rewrites the file, so every elevated repair passes the current
   user's SID, or that user would lock themselves out. The service-only repair never touches credentials or
   the file and takes no SID.
6. **A legacy open file is compromised.** When the existing file still grants `Users`, `Authenticated
   Users`, `Interactive`, `Guests`, `Everyone` or `Local`, provisioning discards what it read, rotates the
   SQL login passwords and the signing secret, writes the new file through decision 3 and logs a warning.
   An access list that cannot be read counts as open.
7. **The running process restarts.** After the one-time securing step the app holds the old secrets, so it
   relaunches instead of continuing with them. The offer to a user on a legacy file is made at most once a
   UTC day.
8. **Access denied is its own case.** `EACCES` and `EPERM` on the file raise `ConfigAccessDeniedError`, a
   kind of setup-required error, so a missing file keeps its own message. The app offers to approve the
   current Windows user (one administrator prompt) and exits cleanly when it is declined. A standard
   user is never left with a half-started app.
9. **Known gap: Entra ID accounts.** Accounts joined through Entra ID have SIDs of the form
   `S-1-12-1-...`, which decision 4 rejects. They cannot be approved by this path.

The file gains an optional `accessGroup` marker with the group name; `schemaVersion` stays 1 and a file
without the marker still reads. The installer script is not changed.

## 3. Consequences

- A second Windows user on a shared PC needs one approval, with one administrator prompt, before the app
  starts for them. This is the price of the fix, and the only behavioural change for people.
- A PC that had the open file gets new SQL passwords and a new signing secret once. Open sessions end.
- The direct entry of decision 2 is per user and per file; if the file is rewritten by a repair, the
  repairing user's entry is written again with it.
- The executable-extension list of the installer is a separate decision and is unchanged.
- Real group creation and the files under `ProgramData` need an elevated shell. They are covered by a real
  access-list test in CI and by the manual check in `DESKTOP.md`; the unit tests cover the SID rule, the
  command line, the error classes and the shape of the script.

## 4. Alternatives Rejected

- **Keep `Users`, rely on the database login limits.** The passwords are the credential; reading them is
  the compromise.
- **Per-user copy of the file (`%AppData%`).** The service and the database are per machine, so the secret
  would exist once per user and rotate unevenly.
- **Protect the file with DPAPI.** The machine scope is readable by every local user, and the user scope
  needs a second copy per user, with the same rotation problem.
- **Add the user to `Administrators`.** Grants far more than the file.
