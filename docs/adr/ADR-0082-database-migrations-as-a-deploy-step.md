# ADR-0082 — Database migrations are a deploy step, not part of start-up

Status: Accepted · Date: 2026-12-04 · Session: desktop start-up review
Amends ADR-0032 (deployment topology) and ADR-0071 (desktop database recovery).

## Context

The desktop app applied its own schema while it started. `bootstrap()` in `electron/main.ts`
called `applyDatabaseSchema()` (`electron/db-apply.ts`) on every launch, which took a
`pre-upgrade` backup, applied pending migrations, re-applied 496 stored procedures when their
content hash had changed, and ran pending seeds — before the window opened.

Three things were wrong with that.

1. **A precaution could kill the app.** On 2026-12-04 a client test machine could not be opened
   at all. A SQL permission tightened the night before made `RESTORE VERIFYONLY` fail, so the
   pre-upgrade backup could not be verified, so the backup threw, so the migration step threw,
   so start-up aborted. The database was perfectly usable. The permission is fixed
   (`GRANT CREATE ANY DATABASE` in `provision.ps1`), but a backup that cannot be taken must
   never be able to stop the app opening a database that needs no backup.
2. **Start-up mutated the user's data without being asked.** An update that half-applied a
   migration on a client PC leaves a schema nobody present can repair. The user had no moment
   at which they agreed to it and no way to decline.
3. **It was slow, every single time.** Measured on the test machine from its own `main.log`:

   | Launch | "Checking the database…" → done | What it did |
   |---|---|---|
   | 2026-12-04 07:36:27 → 07:37:03 | **36 s** | nothing — `0 migration(s), procs unchanged` |
   | 2026-12-04 07:32:36 → 07:33:10 | 34 s | 8 migrations + 496 procs |
   | 2026-12-04 06:14:40 → 06:16:02 | **82 s** before the backup even began | the failed run above |
   | 2026-12-03 20:50:27 | no further line; restarted at 20:52:30 | hung past 2 min, user gave up |

   The 36 seconds with nothing to do is the cost of the check itself: hashing 496 proc files
   and pulling every `sys.sql_modules` definition out of SQL Server to hash that too. Users read
   it as the app hanging.

This breaks the standing rule that start-up never migrates or repairs the database.

The installer already has a place where elevation, waiting and failure are expected and visible:
`build-resources/installer.nsh` runs `electron/setup/provision.ps1` elevated. But it ran it
**once per PC** — guarded by the `MSSQL$PROJECTMGR` service key and `machine.json` — so updates
ran no database step at all. That guard, not the choice of script, is why migrations ended up at
start-up in the first place.

## Decision

1. **The deploy step is the app's own executable run again with `--apply-database`.**
   `electron/db-deploy.ts` holds it; `electron/main.ts` dispatches on the flag before it asks for
   the single-instance lock, so the step runs with no window, no Next.js server and no lock. A
   client PC has no other JavaScript runtime, and the apply logic must not exist twice.
   It is **not** elevated: `pm_app` already owns its own database. Elevation belongs to the
   engine, which `provision.ps1` still handles.
2. **The installer runs it on every install and every update**, immediately after the
   provisioning branch, with `ExecWait`. Exit code 0 is success; 2 means this PC has no engine
   yet (the elevated step above has already told the user) and is passed over silently; anything
   else shows a message saying the data was not changed and that the app will offer to finish.
3. **The pre-upgrade backup moves into the deploy step**, where a failure is visible to whoever
   is installing and the right answer is to stop before touching the data. It no longer sits on
   the path that opens the app.
4. **Start-up reads the schema version and nothing else.** `electron/db-schema-state.ts`
   `readSchemaState()` runs one query. It never writes, never hashes a file and never reads
   `sys.sql_modules`.
5. **The version is a stamp, not a hash.** After a complete, successful apply — migrations,
   procs and seeds all done — the deploy step records one row `schema@<app version>` in
   `app.SchemaMigrations`, replacing any earlier `schema@%` row. Its presence means "this build's
   schema is fully deployed to this database" and nothing weaker. A hash of the bundled files
   would cost the 36 seconds above on every launch and could not say whether the apply finished.
6. **A database that is behind stops the app with a question, not a migration.** The user is
   told in plain words that Modulus needs to update their data before it can open, and is offered
   *Update now* or *Close Modulus*. *Update now* spawns the same `--apply-database` process — the
   same code the installer runs, consented to, in its own process, so a failure there cannot take
   the app down. On failure the user is told their data was not changed and is pointed at the log.
7. **The restore path keeps its apply.** `restoreAction()` restores a `.bak` that may predate the
   current schema, so it still calls `applyDatabaseSchema` — an explicit, consented user action
   that already takes its own `pre-restore` backup — and now writes the stamp, so the next launch
   is not refused.

## Upgrade path for machines already in the field

A PC in the field has no `schema@…` row, whatever schema it is on.

- **Normal case.** The update installer copies the new files and runs `--apply-database`. It
  applies whatever is pending, takes the pre-upgrade backup first, and writes the stamp. The app
  then opens straight away. The user does nothing unusual and sees the work in the installer's
  progress, where waiting is expected.
- **Installer step skipped or failed** (UAC declined at first install, engine missing, the PC
  switched off mid-update). The app refuses to open the database and offers the consented
  update described in decision 6, which runs the same step. No reinstall, no manual SQL.
- **Downgrade.** An older build finds no stamp of its own and offers to update; the updater
  refuses downgrades anyway (ADR-0081), so this only arises when someone installs an old build
  by hand, and it is then a deliberate, consented act.

## Consequences

- Start-up on an up-to-date database is one query instead of 36 seconds of hashing. The
  unresponsive window is gone, and so is the class of failure where a precaution stops the app.
- An update now spends its database time inside the installer. The installer takes longer; the
  app opens immediately. That is the honest place for the wait.
- The installer blocks while the deploy step runs. A step that hangs hangs the installer rather
  than the app — visible, cancellable by the person standing there, and with the old version still
  intact in `<install dir>.previous`.
- `app.SchemaMigrations` gains exactly one row, replaced rather than appended, which also makes
  "which build deployed this database" readable in support.
- The app and the schema can now disagree for a moment. That is deliberate and is the point: the
  app says so instead of quietly changing the data.
- `applyDatabaseSchema` is now called from two places only — the deploy step and restore — and
  neither of them is a path a user walks without having asked for it.
