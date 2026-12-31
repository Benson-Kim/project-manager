# Desktop Edition — Build, Install & Operate

The desktop edition packages the Next.js app with Electron and installs a
private **SQL Server 2022 Express** instance, so a client can run one installer
on any Windows 10/11 x64 PC — no internet, no other software — and keep working
with automatic backups. The web/Docker deployment is unaffected.

## How it works

```
Installer (per user, no admin rights needed)
 ├─ copies the app to %LOCALAPPDATA%\Programs\Project Manager
 ├─ removes a pre-1.0 copy installed for all users (C:\Program Files), keeping data   (admin prompt, once)
 └─ only if %ProgramData%\Project Manager\machine.json is missing (a new PC):
    runs resources\setup\provision.ps1  (admin prompt, once; idempotent; also the app's "Repair")
      ├─ installs SQL Server 2022 Express, instance PROJECTMGR   (first install only)
      ├─ TCP 127.0.0.1:14330 only + firewall block rule           (not reachable from the network)
      ├─ pre-creates the database (`READ_COMMITTED_SNAPSHOT ON`); `sa` disabled
      ├─ login pm_app (random password): db_owner of its database only + CREATE ANY DATABASE (no dbcreator/sysadmin)
      ├─ login pm_web (random password, optional `sqlWeb` in machine.json): app_executor (`EXECUTE` on `dbo` only)
      ├─ service restarts itself after a failure; signed-in users may start it (not stop or configure)
      ├─ %ProgramData%\Project Manager\Backups  (writable by the SQL service)
      ├─ %ProgramData%\Project Manager\Uploads  (attachments; writable by every local user, ADR-0026)
      └─ %ProgramData%\Project Manager\machine.json  (DB credentials, auth secret, uploadsDir; Admin/SYSTEM-owned, readable only by the Modulus Users group)

The installer runs provisioning only on a PC that has no database engine yet, so a PC set up
by an earlier build keeps the login it was given. A login without `CREATE ANY DATABASE` can
write a backup but never verify or restore one, so the app checks at start-up and offers the
repair (one administrator approval, once a day at most, and the app still opens if nobody can
approve it). `electron/backup-permission.ts`.

App launch (normal user, no admin needed)
 ├─ reads machine.json, starts a stopped SQL service and waits for a working login
 │    (a PC provisioned before F1 has no uploadsDir: the app runs with file uploads off
 │     and offers the one-time setup once per user; it never blocks start-up, ADR-0026 §9)
 ├─ reads the schema version                         (electron/db-schema-state.ts)
 │    one query for the schema@<version> stamp — no migration, no backup, no writes
 │    behind this build: stops and offers an update the user agrees to (ADR-0082)
 ├─ ensures an active admin account exists           → shows a one-time password if it created one
 ├─ starts the Next.js utilityProcess on 127.0.0.1:<ephemeral port>  (pm_web, per-launch X-Modulus-Desktop-Token, UPLOADS_DIR = uploadsDir)
 │    waits up to 3 minutes: right after Windows starts, the first start is slow
 ├─ every 30 s checks the database engine still answers; if it stopped, starts it
 │    (allowed once provisioning granted it) or offers Repair connection inside the app
 └─ daily verified backup in %ProgramData%; copying to a user folder is opt-in (*Choose backup copy folder…*),
      where new attachment files are mirrored into <backup folder>\Uploads
```

## Connection recovery ([ADR-0071](adr/ADR-0071-desktop-database-recovery.md))

Startup, resume, window focus and the database watchdog share automatic recovery.
Before sign-in sends credentials, the desktop host checks the connection, starts a
stopped service and waits until SQL accepts its configured login. The sign-in
button shows “Connecting to your data”; entered values stay in the form. Concurrent
checks share one recovery attempt. Recovery never repeats authentication or a write.

If Windows refuses the start, the app offers **Repair connection**. Approving the
Windows administrator prompt runs service-only provisioning: it makes the existing
service start automatically, configures restart after failure, grants signed-in
users query/status and start rights on this service, then starts it. Older PCs may
need this approval once because ordinary app updates skipped provisioning. Repair
keeps database credentials, machine.json and database files. The background offer
appears once per outage; pressing Sign in can retry after a declined prompt.

A failed repair offers **Copy support details**. The clipboard contains the app
version, time, service name and diagnostic file paths, without credentials. Detailed
Windows service exit codes and command output go to the rotating application log.
The app leaves open pages and form values in place after recovery. A browser has no
desktop bridge and follows its existing sign-in flow.

Windows acceptance before release: use a standard account with a stopped service;
repeat without its service-start permission and approve the in-app repair; decline
the prompt and retry; resume after sleep; confirm concurrent sign-in/watchdog checks
show one repair dialog and successful recovery submits authentication once. Confirm
service-only repair leaves machine.json unchanged and grants no stop/configure rights.
Unit tests and a Linux CI run do not establish these Windows behaviours.

## Building the installer (Windows x64 developer PC)

```sh
npm ci
npm run electron:build      # fetches + verifies SQL Server media if needed, then builds everything
```

Output: `dist-installer/ProjectManager-Setup-<version>.exe` (~370 MB) plus
`ProjectManager-Setup-<version>.exe.sha256`, and the update-feed files
`latest.yml` and `ProjectManager-Setup-<version>.exe.blockmap`. The script
prints the size and SHA-256 and fails if `.env` files or `node_modules` leak
into the package.

For clients, prefer the installer from the latest
[GitHub Release](https://github.com/Benson-Kim/project-manager/releases/latest)
(built by CI, see **Updates**) over a local build.

Copy both files to the client PC (USB, network share, download) and check the
copy before installing — a failing USB stick can produce a truncated file:

```powershell
Get-FileHash .\ProjectManager-Setup-1.0.0.exe   # must equal the value in the .sha256 file
```

Build from a clean, committed checkout: the build records the git commit (and
whether the tree was dirty) in the app.

| Command | Purpose |
|---|---|
| `npm run electron:fetch-sql` | Download the pinned SQL Server media (`scripts/desktop/sql-express.pin.json`) and verify its SHA-256 |
| `npm run electron:build` | Full clean build → update installer (`dist-installer`, no SQL Server media; latest.yml and the .blockmap describe it) |
| `node scripts/desktop/build.mjs --full` | First-install installer for a new PC (`dist-installer/full/Modulus-Setup-Full-<version>.exe`, carries the SQL Server media) |
| `npm run electron:build:dir` | Same, unpacked (`dist-installer/win-unpacked`) for quick inspection |
| `npm run electron:dev` | Run the desktop host against an existing `next build` (needs a provisioned machine or `PM_MACHINE_CONFIG`) |
| `npm run electron:test-db` | Integration test of schema apply / backup / restore / admin bootstrap against a real SQL Server (see below) |
| `npm run desktop:force-update` | Make the latest release **required** for every installed app (see **Updates**) |

Before a big release, test the installer on a clean Windows PC/VM (install →
sign in with the shown admin password → add a record → *Back up now* → install
the next version over it → data still there).

### Code signing ([ADR-0034](adr/ADR-0034-desktop-update-signing.md))

Releases are signed with a publicly trusted certificate, and every installed app
verifies an update's signature (valid chain + one of the publisher subjects baked into
the app) before installing it. Nothing is imported into the PC's trust store.

- **Methods** (`scripts/desktop/signing.cjs`, exactly one per build):
  Microsoft Artifact Signing, formerly Trusted Signing (`PM_AZURE_SIGN_ENDPOINT`,
  `_ACCOUNT`, `_PROFILE` + `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`,
  `AZURE_CLIENT_SECRET`); an OV certificate whose key the CA's signing tool holds
  (`PM_SIGN_CERT_SHA1`); or the old self-issued PFX (`CSC_LINK`), kept only for a
  bridging release. `PM_PUBLISHER` is the signing certificate's full subject.
- CI reads them from the `desktop-release` GitHub environment (variables and secrets);
  set-up and the per-release steps are in [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md).
- Every exe, DLL and native module is signed with an RFC 3161 timestamp, except the
  Microsoft-signed SQL Server media. A signed build that fails to sign any file fails,
  and CI checks the installer's signer and timestamp before publishing it.
- Without signing settings the release job builds unsigned (with a warning) and apps
  do not verify signatures. That is every release up to 2026-11-17.
- Changing the signing subject needs one **bridging release**: signed the old way, with
  `PM_NEXT_PUBLISHER` set to the new subject (RELEASE-CHECKLIST.md).
- SmartScreen can still show "Windows protected your PC" on a first install until the
  new certificate builds reputation; the person clicks *More info → Run anyway* once and
  checks the `.sha256`. Updates installed by the app never show it.
- Local builds: set one method's variables and `PM_PUBLISHER` together; the build
  refuses one without the other.

## Updates

Every merged PR on `develop` whose CI is fully green (lint, types, unit, build,
database, e2e) becomes a desktop release, so nobody has to send installers
around:

```
PR merged → CI green on develop → desktop-release.yml (Windows runner)
  ├─ skipped if the merge says [no-release] (see Merging without a release)
  ├─ skipped if nothing that reaches the app changed (docs, CI, tests only)
  ├─ version = newest vX.Y.Z tag + 1 patch (or package.json's version if higher)
  ├─ build.mjs --stage-only (PM_VERSION, licensing; no signing secrets)
  ├─ build.mjs --package-only (signing secrets, feed = this repo's GitHub Releases)
  ├─ GitHub Release vX.Y.Z: installer, .sha256, .blockmap, latest.yml, "What's new" (see Release notes)
  └─ keeps the newest 10 releases
```

What installed apps do (`electron/updater.ts`):

- Check 30 s after start and every 4 hours (tray → *Check for updates* checks now).
- Download a new version **in the background**. Only the changed blocks are
  downloaded (`.blockmap`): a few MB, about 1% of the ~400 MB installer
  (measured between 1.0.5 and 1.0.8). The blocks are taken from the installer
  this PC was installed from (`%LOCALAPPDATA%\project-manager-updater\installer.exe`).
  electron-updater replaces that installer's blockmap with each version it downloads, so
  one update downloaded and not installed used to turn every later update into a full
  download. The app now puts the matching blockmap back before each check
  (`electron/update-cache.ts`). A PC with no such installer, or more than 10 releases
  behind, downloads one update in full.
- **Optional update (default):** a Windows notification and a tray item
  *Install update X.Y.Z*. Clicking the notification (also later, in the Action
  Center) brings the app to the front and asks *Restart and update* / *Later*.
  A newer notice replaces the older one, and quitting the app removes it, so no
  notice is left that nothing answers. Nothing installs until the user chooses
  *Restart and update*; quitting does not install it. A reminder comes once a
  day.
- **Required update:** a warning ("save your work"), then the app restarts to
  install it after 5 minutes (or at once with *Restart now*).
- Installing: the app closes, the installer runs silently (a few minutes, no
  window; 6 on a busy test PC) and the app reopens.
  No administrator approval: the app is installed per user and the database
  engine is already set up. The installer upgrades the database itself (a backup
  first, then the migrations), so the app opens straight away afterwards.
- After the restart a tray notice says *Update installed*. If the old version is
  still running, it says *Update not installed* and offers the update again;
  `main.log` has the reason. If the installer cannot start, the app stays open
  and says so.
- Offline or GitHub unreachable: logged only, the user is not bothered.
- **Always the newest version.** Every installer is the whole app, and it runs every
  migration the database has not had yet, in order, so a PC on 1.0.8 goes
  straight to the newest release without installing the ones between. Clicking the
  notification, the tray's *Install update* and *Check for updates* each ask the feed
  first, and a newer release replaces one downloaded earlier (its tray item and notice
  go). Apps before this change offered the downloaded version until their next 4-hourly
  check; quitting and reopening the app also makes it check at once.

### Release notes ("What's new")

The update dialogs show the release's notes, written for the people who use the app.
They come from `Release note:` lines in the merge commit's message (the body of
`gh pr merge --merge --body`, or the merge dialog on GitHub), one line per change:

```
Release note: Notes can live outside a project, in notebooks everyone shares.
Release note: Notes is in the main menu.
```

`Release note: none` leaves a PR out. A PR without one shows its title, minus the commit
type, decision-record, plan and PR numbers and CI tags (`scripts/desktop/release.mjs`,
`userFacing`); write a release note instead of relying on that. Never put ADR, plan or
PR numbers, file paths or developer terms in a release note.

### Merging without a release

Put `[no-release]` in the merge commit's message to land work on `develop`
without publishing a version: in the PR title when GitHub's default merge body is
used, or in the body given to `gh pr merge --merge --body`. CI still runs; only the release job stops. The next merge that releases
ships everything since the last version, with the held PRs' `Release note:` lines
in its "What's new", so keep writing them.

Every merge after a held one sees the held changes as new, so even a docs- or
test-only PR then releases unless it also says `[no-release]`. A hold beats
`[force-update]`: put the force on the merge that releases.

### Making an update required (the "force" command)

| How | When to use |
|---|---|
| Put `[force-update]` in the PR title (or the commit message pushed to `develop`) | The fix itself must reach everyone |
| `npm run desktop:force-update` | Make the latest published release required (needs `gh auth login`) |
| `npm run desktop:force-update -- 1.0.7` | Only PCs below 1.0.7 must update |
| `npm run desktop:force-update -- --off` | Make updates optional again |

The rule lives in `latest.yml` as `minimumVersion` and is carried into every
later release, so a PC that skipped a required version is still made to
update. When the previous release or its `latest.yml` cannot be read, the
release job fails instead of publishing without the rule; re-run it. Logic: `scripts/desktop/release.mjs` and `electron/update-policy.ts`
(both unit-tested).

Old releases can be deleted by hand to free storage; keep their `vX.Y.Z` tags.
The version number, the change check and the release notes follow the newest
tag, so a deleted release never makes a version number repeat. The rule is
carried from the newest release still published; with none left, the next
release starts without one (the job says so in a notice). Deleting the newest
tag as well makes its number come round again, and PCs already on that
version would ignore the release.

### Notes
- PCs installed from a build without a feed (before 1.0.0, or built with
  `PM_UPDATE_FEED=off`) need one manual install of the latest release; from
  then on they update themselves. Run it **signed in as the person who uses
  the app**. On a PC with a pre-1.0 version it removes the old copy (one admin
  prompt); the database, backups and settings stay.
- Each Windows account that uses the app installs it once (no admin rights
  needed once the PC's database engine is set up). They share the same data.
- Feed settings at build time: `PM_UPDATE_GITHUB=owner/repo` (default: this
  repo), `PM_UPDATE_URL=<https folder>` for a self-hosted feed (the public tester
  feed; CI takes it from the `desktop-release` environment), or
  `PM_UPDATE_FEED=off`. The folder URL is readable in every installer, so the build
  refuses `http`, credentials, query strings (signed links) and fragments. A
  self-hosted folder must answer HTTP range requests and
  keep the older releases' `.blockmap` files next to their installers. The app
  fetches each changed part with its own request, as it does from GitHub: a single
  multi-range request timed out on a slow PC, which then downloaded the whole installer.
- Releases are public (the repository is public); they contain the app and the
  SQL Server Express media, never `.env` files or secrets.

### Integration test

```sh
PM_TEST_SQL_HOST=127.0.0.1 PM_TEST_SQL_PORT=1433 \
PM_TEST_SQL_USER=<sysadmin login> PM_TEST_SQL_PASSWORD=... \
PM_TEST_BACKUP_DIR=<folder the SQL service account can write> \
npm run electron:test-db
```

Uses a throwaway database `PM_DesktopTest_<random>` and drops it afterwards.

## What the client does

1. Sign in to Windows **as the person who will use the app** (not as the
   administrator account) and run `ProjectManager-Setup-<version>.exe`.
   On a new PC Windows asks once for administrator approval (type the admin
   password if this person is not an administrator) to set up the database
   engine; that takes 5–15 minutes. Updates never ask again.
2. Open Project Manager. On first start it shows the **admin** one-time
   password (with a *Copy password* button); the app forces a new password at
   first sign-in.
3. Work. Closing the window keeps it in the tray, where backups keep running.
   From there it opens no window on its own for a lost database connection, a failed
   backup or a licence reminder: the first is repaired quietly (it is in the log), a
   failed backup is one Windows notification a day, and the last waits until the
   window is opened.
   *Open in new window* (header, next to the bell) opens the current page in a
   window of its own, to move it to another screen. It opens where the last one
   was closed, or on a screen other than the main window's. Shift- or Ctrl-click
   on a link does the same.

Tray menu: *Install update X.Y.Z* (when one is ready), *Back up now*, *Open
backups folder*, *Choose backup copy folder…*, *Restore from backup…* (requires
active Modulus Admin credentials), *Open log files*, *Check for updates*, the
version, *Quit*. It never resets passwords: anyone at the PC can open it (see
Troubleshooting for a lost admin password).

Window titles show the page only (*Projects*, not the browser tab's *Projects —
Project Manager · Project Manager*), and the setup wizard names the app once,
in its title bar (its footer shows *Version X.Y.Z*).

## Data, backups, restore

| What | Where |
|---|---|
| App | `%LOCALAPPDATA%\Programs\Project Manager` (per user) |
| Database | SQL Server instance `PROJECTMGR`, database `ProjectManager` |
| Backups (on this PC, last 14) | `%ProgramData%\Project Manager\Backups` |
| Backup copies (last 30, opt-in) | disabled by default until *Choose backup copy folder…* is selected (suggested `%OneDrive%\Project Manager Backups` or `Documents\Project Manager Backups`) |
| Attachments (ADR-0026) | `%ProgramData%\Project Manager\Uploads`, files named by their SHA-256 in `ab\cd\` shards; shared by every Windows user on the PC |
| Attachment copies | `<backup copy folder>\Uploads` — new files are added after each backup, nothing is deleted there |
| App logs | `%APPDATA%\Project Manager\logs\main.log` (rotates at 5 MB; `main.log.1`–`.3` are older) |
| Setup/repair log | `%ProgramData%\Project Manager\logs\provision.log` |
| SQL Server setup logs | `C:\Program Files\Microsoft SQL Server\160\Setup Bootstrap\Log` |

- A backup runs at start-up when the last one is older than 24 h, then hourly
  checks while the app runs. Each is checked with `RESTORE VERIFYONLY`.
- A backup is always taken before database upgrades and before a restore.
- Point the copy folder at a different disk, mapped network drive or synced
  cloud folder — copies on the same disk do not survive a disk failure. A
  network folder needs a drive letter: `\\server\share` is refused, and a copy
  folder saved that way by an older version is switched off with a message.
- **Restore:** tray → *Restore from backup…* → verify an active Modulus Admin
  account when prompted → pick any `.bak` (also from another PC). Older backups
  are upgraded to the current schema automatically.
- **Calendars after a restore:** the next sync writes the restored to-dos to the
  connected calendar again. Moves and deletions made in the calendar since the
  backup are not applied. Events of to-dos added after the backup stay in the
  calendar: delete them there. An overdue to-do's event may keep a later date;
  editing that event later, even only its title, then moves the to-do to that date.
- If Modulus closes because calendar sync could not be prepared, open it again:
  it finishes the restore before it starts.
- **Administrator approval:** the chosen file is first copied into
  `Backups\Staging`, which ordinary users cannot write, so it cannot be swapped
  between the check and the restore. When this Windows user cannot write there,
  Windows asks for an administrator once (`setup\stage-restore.ps1`, hash
  checked like the other setup files). The copy is made only of a `.bak` on a
  local drive, with no symbolic link or junction in its path (a volume mounted
  into a folder is fine), whose bytes are the ones the signed-in user picked. Without the approval nothing changes.
- **Web server login:** a backup holds the web server's database user for the
  PC it was made on. Every restore makes that user again for this PC's login,
  as `app_executor` only (`db\restore\map-web-login.sql`). A PC restored before
  this was added, and showing no data: restore the same backup again.
- **Move to a new PC:**
  1. On the old PC, choose a backup copy folder, then *Back up now*: the folder
     then holds the `.bak` and `Uploads`.
  2. Copy that whole folder to the new PC: a local disk or a USB drive. A
     network or mapped drive is refused for the restore.
  3. Install on the new PC and sign in. Then *Restore from backup…* with the
     latest `.bak`, using an administrator account of the **new** installation.
     A standard Windows user needs an administrator to type their password once.
  4. After the restore, sign in with the accounts from the old PC. The final
     message says how many attachments have no file on this PC.
- **Attachments are not in the `.bak`.** Their bytes live in the Uploads
  folder; the database holds only names, sizes and hashes.
  - *Restore from backup…* copies the files back after the database. It
    copies every file the Uploads folder lacks, first from `Uploads` next to
    the chosen `.bak`, then from `<backup copy folder>\Uploads`. The final
    message says how many, and how many attachments still have no file on this
    PC.
  - By hand (e.g. attachments were still off when you restored): copy
    `<backup copy folder>\Uploads` into `%ProgramData%\Project Manager\Uploads`,
    keeping the `ab\cd\` folders.

## Uninstall

Uninstalling (Settings → Apps, no admin rights needed) removes the app for
that Windows account only; the database and backups stay (client data). To remove everything: uninstall **Microsoft SQL Server 2022** from
*Apps & features* and delete `%ProgramData%\Project Manager`.

## Troubleshooting

- *"Database setup needed"* on start → click **Repair** (re-runs provisioning
  elevated; safe to repeat). Details in `provision.log`.
- *"Modulus needs to update your data"* on start → the installer's database step
  did not finish on this PC, so the app will not touch the data on its own
  (ADR-0082). Click **Update now** — it takes a backup first and then applies the
  migrations — or run the Modulus installer again, which does the same thing. No
  administrator approval is needed either way. Details in `main.log` under
  `[deploy]`.
- *"Attachments need a one-time setup"* after an update, or *"File uploads are
  not set up on this PC yet"* in a record → the PC was provisioned before F1,
  and only an administrator can create the shared Uploads folder. Everything
  else works meanwhile, including locations.
  - **At the PC:** tray → *Set up attachments (administrator)…*, approve the
    prompt with an administrator account, then restart the app.
  - **Remotely** (as an administrator, or as SYSTEM from a deployment tool;
    safe to repeat; it is the same script the installer and Repair run):

    ```powershell
    $app = Get-Item 'C:\Users\*\AppData\Local\Programs\Project Manager\resources' | Select-Object -First 1
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$($app.FullName)\setup\provision.ps1" `
      -SqlInstaller "$($app.FullName)\sql-express\SQLEXPR_x64_ENU.exe"
    ```

    Only a PC set up from the full installer has the `sql-express` folder; an update
    removes it. Where it is missing and the engine must be installed, run
    `Modulus-Setup-Full-<version>.exe` instead.

    Exit code 0 means done. Each user gets uploads the next time they start the
    app. machine.json keeps `schemaVersion: 1`, so an older app that another
    Windows user still runs on the same PC keeps working.
- **Rule for future desktop changes:** anything that needs an administrator
  turns its feature off until IT acts. It never blocks start-up, because the
  client's staff are standard users and updates install themselves.
- *"Download failed … The stored file may have been changed, damaged or removed
  on this PC"* → the file in the Uploads folder no longer matches what was
  uploaded (edited, deleted, quarantined by antivirus, or a disk error), so the
  app refuses to hand it out. Restore it from `<backup copy folder>\Uploads`
  (same `ab\cd\<hash>` path); `main.log` names the attachment.
- Admin locked out / password lost → *Lost the administrator password?* on the sign-in
  page makes a new one after a Windows administrator approves (ADR-0101). If nobody has
  signed in yet, opening Modulus again is enough: it shows a new password. For any other
  account, an administrator resets it in Settings > Users. The tray has no password
  reset, on purpose: anyone at the PC can open it.
- An update notice keeps coming back, or every update downloads ~400 MB →
  `main.log` shows each download's size (a line "Full: …, To download: …"), and
  its `[updater]` lines say what happened at *Restart and update*. *Update not
  installed* after a restart means the silent installer stopped; run the
  latest installer by hand once (data stays).
- Notices filed under *Electron* in the Action Center, and clicking one does
  nothing → a development PC: `npm run electron:dev` leaves a Start-menu
  `Electron.lnk` with the app's ID, and Windows sends the click to that copy.
  Delete the shortcut while testing an installed build.
- *"Sign in is not possible: the database is not responding"*, or a *"The
  database has stopped"* dialog → the SQL Server service stopped (2026-10-12 a
  client's stopped at 04:59, likely an update, and every sign-in failed for
  hours). Restart the PC. Once IT has run provisioning again (the remote command
  above, safe to repeat) the service restarts after a failure and the app starts
  it by itself; PCs provisioned before that only get the dialog.
- *"The application server did not start within 180s"* → start the app again;
  the second start is faster. `main.log` shows how long `[next]` took to say
  Ready.
- Anything else → tray → *Open log files* and send `main.log`.

## Source layout

```
electron/
  main.ts            startup orchestration, windows, tray actions, backup schedule
  machine-config.ts  reads %ProgramData%\Project Manager\machine.json
  sql-service.ts     service state + elevated Repair
  db-apply.ts        migrations / procs / seeds (port of scripts/db-apply.sh)
  backup.ts          BACKUP / VERIFYONLY / copy / retention / RESTORE
  uploads-mirror.ts  copies new attachment files to <backup copy folder>\Uploads (tests/)
  admin-account.ts   admin bootstrap when no administrator is active (argon2id)
  next-server.ts     Next.js standalone child process (auto-restart)
  updater.ts         background download, optional/required update prompts, install outcome
  update-cache.ts    keeps the differential download base in step (tests/)
  update-policy.ts   required-update rule, install outcome, release-notes text (tests/)
  tray-menu.ts       the tray menu, with no password actions (tests/)
  window-title.ts    window titles without the app name (tests/)
  setup/provision.ps1  idempotent engine provisioning (asks for admin approval itself)
  setup/remove-all-users-install.ps1  removes a pre-1.0 all-users copy (keeps data)
  tests/             update-policy, update-cache, tray-menu, window-title, machine-config,
                     next-server-env, uploads-mirror, log (vitest); db-integration.ts
                     (npm run electron:test-db)
build-resources/     icon.ico/png, installerHeader.bmp + installerSidebar.bmp (wizard logo,
                     24-bit, from icon.png), installer.nsh (NSIS hooks: runs provision.ps1,
                     wizard texts and footer)
electron-builder.config.cjs
scripts/desktop/     build.mjs (refuses a standalone with build-machine files or missing traced files),
                     fetch-sql-express.mjs, sql-express.pin.json, test-db.mjs,
                     release.mjs (CI release steps + force command; tests/),
                     update-feed.cjs (the feed written into app-update.yml; tests/)
.github/workflows/desktop-release.yml   called by ci.yml after a green push to develop
```

## Security notes ([ADR-0032](adr/ADR-0032-deployment-topology-and-backups.md))

- **Shared-PC OS trust boundary:** `%ProgramData%\Project Manager` and
  `machine.json` are Administrator/`SYSTEM`-owned with reparse-point checks, and
  standard users only hold narrow access rights. `machine.json` is readable only
  by `SYSTEM`, Administrators and the local group `Modulus Users` (beta:
  `Modulus Beta Users`; [ADR-0080](adr/ADR-0080-machine-config-access-group.md)).
  The user who installs is approved; each other Windows user on the PC is
  approved once through one administrator prompt, and a standard user who is
  not approved gets that offer and the app then exits cleanly. A file found with
  the old open access list is treated as compromised: the SQL passwords and the
  auth secret are replaced and a warning is written to `provision.log`. Local
  administrators and anyone approved remain inside the PC trust boundary, and
  Entra ID accounts cannot be approved this way. An office that needs strict
  per-user isolation must run the server edition ([ADR-0032](adr/ADR-0032-deployment-topology-and-backups.md#shared-pc-os-trust-boundary-desktop-hardening)).

### Manual check: who can read `machine.json` (elevated PC)

Run once per release that touches provisioning, on a PC with two Windows accounts, one of them an
administrator. The unit tests and the CI access-list test cannot create a real local group or exercise
`%ProgramData%`, so this check stays manual. Never start the app from a developer shell for it.

1. **Fresh install.** `icacls "%ProgramData%\Modulus\machine.json"` lists `SYSTEM`, Administrators, the
   `Modulus Users` group and the installing user, and no `Users`, `Everyone` or `Authenticated Users`. The
   app starts without a sign-out.
2. **Upgrade from the old open file.** Put a copy of the old access list back (`icacls` grant `Users`
   read), run the repair. Afterwards `icacls` shows no `Users`, `provision.log` holds the warning about the
   open file, and the SQL passwords and the auth secret differ from before. The app relaunches by itself.
3. **A second Windows user.** Sign in as the other account, start the app: it offers to approve this
   Windows user. Accept the administrator prompt; the app starts without signing out of Windows.
4. **A standard user who is not approved.** Decline the prompt: the app exits cleanly, with no error
   report, and the same offer comes back at most once a day.
5. **Beta build.** The group is `Modulus Beta Users`, the folder `Modulus Beta`, and the client group is
   untouched.
- **Least privilege on the instance:** elevated provisioning pre-creates
  `ProjectManager`, scopes `pm_app` to `db_owner` of only its own database (no
  `dbcreator`, no `sysadmin`, `sa` disabled, `xp_cmdshell` off, plus `CREATE ANY
  DATABASE` for the `RESTORE` metadata statements) for schema apply,
  backup and restore, and provisions `pm_web` (stored in optional `sqlWeb` inside
  `machine.json`, keeping `schemaVersion: 1`) in `app_executor` (`EXECUTE` on
  `SCHEMA::dbo` only) for the Next.js web server. Internal helper procedures and
  the licence's writing procedures live in `SCHEMA::internal`, so the web login cannot save a
  licence or mark an installation as kept (ADR-0105). A PC provisioned before the split
  continues running non-blockingly while offering **Repair** once.
- **Runtime & update integrity:** Electron fuses lock down the runtime
  (`runAsNode: false`, `onlyLoadAppFromAsar: true`,
  `enableEmbeddedAsarIntegrityValidation: true`, `enableCookieEncryption: true`,
  `grantFileProtocolExtraPrivileges: false`, inspect/`NODE_OPTIONS` disabled). A
  build-sealed SHA-256 manifest inside `app.asar` protects unpacked
  `resources/db`, `resources/standalone` and `resources/app-update.yml`, while
  the Next.js `utilityProcess` enforces a strict OS env allowlist, exact `Host`,
  and a per-launch `X-Modulus-Desktop-Token`. Auto-updates read the feed URL and
  publisher subjects baked inside `app.asar` and verify valid Authenticode + PE
  version anti-downgrade (`> current`) both on download and again immediately
  before `quitAndInstall()` ([ADR-0034](adr/ADR-0034-desktop-update-signing.md)).
- **Opt-in backup copies & restore gate:** Tray *Restore from backup…* requires
  active Modulus Admin credentials. Daily `.bak` snapshots stay in `%ProgramData%`
  until the user opts in via *Choose backup copy folder…*; external `.bak` copies
  are not encrypted by SQL Server Express and rely on OneDrive/share access
  controls and BitLocker.
