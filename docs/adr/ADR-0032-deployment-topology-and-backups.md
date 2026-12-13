# ADR-0032 — Deployment topology and backups

Status: Accepted · Date: 2026-10-16 · Session: whole-codebase review (architecture challenge)
Supersedes the backup design in PLAN.md §5 and the GitLab wording in PLAN §1/§8, STANDARDS §4,
SECURITY.md and RESTORE-RUNBOOK.md.

## Context

The app ships in two editions and the documents never said which one an office should run,
who hosts it, or where its backups go:

- **Desktop** (Electron + private SQL Server Express): one database per PC. Two project managers
  cannot see each other's projects unless they share the PC. Every local Windows account that
  can run the desktop app reads `machine.json` (which remains readable to local standard users),
  so the PC itself remains the confidentiality boundary even after the Chain 1 & Chain 2 shared-PC
  hardening. Local verified backups stay in `%ProgramData%\Project Manager\Backups` and off-box
  copying to a user folder (e.g. OneDrive or a network share) is opt-in (`Choose backup copy
  folder…`).
- **Server** (Docker Compose: Next.js + SQL Server 2022): shared data, per-user accounts, the
  access levels and audit trail the rest of the design assumes. It needs a host the office
  controls and someone to run it.
- `scripts/backup.sh`, `restore.sh` and the runbook uploaded to the **GitLab** Generic Package
  Registry with a CI job token. The repository is on GitHub; the registry never existed for it.
  `backup.yml` rehearses a backup and restore on an ephemeral container every night, which
  proves the scripts, not that any production database is backed up.

## Decision

1. **Two supported configurations, nothing in between.**
   - *Single-user desktop*: one person, one PC, their own projects. Accepted risks are
     written in DESKTOP.md ("Security notes"): every local account on that PC is trusted,
     backups rely on OneDrive and BitLocker.
   - *Server edition for a team*: one Docker Compose stack on a host the office owns (an
     on-premises VM or a small cloud VM), binding `127.0.0.1:3000` by default behind a reverse
     proxy that terminates TLS, with `AUTH_URL` set to the public origin and
     `TRUSTED_PROXY_COUNT` matching the exact number of trusted proxy hops (`N=1` for a single
     Nginx/Caddy/ALB hop, `N=2` when fronted by CloudFront + ALB/Nginx). Client IP extraction
     selects `addrs[addrs.length - TRUSTED_PROXY_COUNT]` so spoofed client prefixes cannot inject
     arbitrary buckets, and the desktop host strips forwarding headers outright with
     `TRUSTED_PROXY_COUNT=0`.
   - When deploying on AWS behind CloudFront + ALB/reverse proxy, protect origins with AWS WAFv2
     (managed rules + rate-based rules) and Shield Advanced, restrict origin ingress to the
     CDN prefix list plus an injected custom origin secret header, and encrypt audit/proxy access
     log buckets with SSE-KMS scoping bucket/key policies with `aws:SourceArn` and
     `aws:SourceAccount` to prevent confused-deputy log forgery.
   - **Concrete proxy & AWS edge recipes** (matching `docs/SECURITY.md`):
     - *Nginx (`TRUSTED_PROXY_COUNT=1`):* bind Next.js to `127.0.0.1:3000` and set
       `proxy_set_header Host $http_host; proxy_set_header X-Forwarded-Host $http_host; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`.
     - *Caddy (`TRUSTED_PROXY_COUNT=1`):* `reverse_proxy 127.0.0.1:3000` (strips untrusted client
       forwarding headers by default and sets `X-Forwarded-For` / `X-Forwarded-Proto` /
       `X-Forwarded-Host`).
     - *AWS CloudFront → ALB (`TRUSTED_PROXY_COUNT=2`):* ALB security group allows inbound `443`
       only from `com.amazonaws.global.cloudfront.origin-facing`; CloudFront injects a custom
       origin secret header (e.g. `X-Origin-Verify`) enforced by the ALB listener rule (`403` on
       mismatch); CloudFront attaches AWS WAFv2 (managed rules + rate-based rules on `/login`,
       `/api/auth/*`, `/api/files*`) + Shield Advanced; S3 access/WAF/CloudTrail logs use
       SSE-KMS with `aws:SourceArn` / `aws:SourceAccount` conditions and CloudWatch alarms on WAF
       blocks, `403` origin bypass attempts, and 5xx spikes.
   - One process, one database: the in-process sliding-window limits of ADR-0031 and the SQL fixed
     windows are exact. Nothing here scales out, and nothing needs to for a project office.
   - A desktop installation is not migrated to a server by hand: the server edition is
     chosen before data exists on more than one PC, or its database is restored from one
     desktop's `.bak` once (the formats are the same SQL Server).
2. **Backups run on the host, not in CI.** `scripts/backup.sh` writes the full + differential
   + log set and the uploads archive into `BACKUP_OUT_DIR` on the host (a directory the
   operator mounts or syncs). An optional `BACKUP_UPLOAD_CMD` is run with each file's path
   as its argument, so the operator plugs in `rclone copy`, `az storage blob upload`,
   `aws s3 cp` or a network copy without the script knowing the target. Retention is applied
   to the local directory (`BACKUP_RETAIN_DAYS`, default 30); off-site retention belongs to
   the target. A host cron (or a Windows task) calls the script daily; the runbook has the
   lines.
3. **Restore reads from a directory.** `scripts/restore.sh <stamp>` and
   `scripts/restore-files.sh <stamp>` take the set from `BACKUP_SOURCE_DIR` (default
   `BACKUP_OUT_DIR`), after the operator copied it back from off-site if needed. The restore
   chain (full → diff → log, NORECOVERY until the last) is unchanged.
4. **CI keeps the rehearsal.** `backup.yml` still backs up and restores a seeded database on a
   throwaway container every night, which is the only automatic proof that the scripts and
   the chain work. It is not a backup of anything.
5. **Desktop backups** keep verified local snapshots in `%ProgramData%\Project Manager\Backups`,
   while copying `.bak` files out to a user-chosen folder (e.g. OneDrive or a network share) is
   **opt-in** — disabled by default (`backupCopyEnabled: false`) until the user explicitly selects
   a folder via tray → *Choose backup copy folder…*. SQL Server Express cannot use `BACKUP … WITH
   ENCRYPTION` without a certificate the user would have to keep somewhere safer than the backup
   itself; opt-in folder selection plus the target's OS/account encryption (OneDrive account
   protection + BitLocker) is the honest control.

## Shared-PC OS trust boundary (Desktop hardening)

A shared Windows PC has both standard users and Windows administrators. Desktop hardening enforces
clear tamper-resistance and least-privilege controls inside the desktop host while keeping the
underlying OS boundary explicit:

- **Enforced controls inside the desktop host:**
  - **Windows Standard-User vs. Administrator split:** `%ProgramData%\Project Manager` and
    `machine.json` are owned by Administrators/`SYSTEM` with parent-directory ownership and
    reparse-point checks (`Assert-NoReparsePoint`, `Test-TrustedAdminOwner`, runtime owner SID
    and reparse checks in `electron/machine-config.ts`). `Uploads` and `Backups` restrict access to
    `SYSTEM`, `Administrators`, and the `Modulus Users` access group (ADR-0080; `BUILTIN\Users` is
    removed). `Uploads` uses split directory/file inheritance with explicit `OWNER RIGHTS` (`S-1-3-4`)
    folder caps blocking `WriteAttributes`, `Delete`, `DeleteSubdirectoriesAndFiles`, and implicit
    `WRITE_DAC` junction creation on subdirectories; `Backups` grants approved standard users
    read-only (`ReadAndExecute`) so tray backup copies continue working without `.bak` tampering;
    and `Backups\Staging` has a protected DACL restricted exclusively to `SYSTEM`,
    `Administrators`, and the SQL Server service account (`$ServiceSid`), with recursive reparse
    checks on Repair.
  - **Backup & restore hardening:** Desktop backups hold `sp_getapplock('modulus-backup-op')`
    across `BACKUP DATABASE ... WITH CHECKSUM`, `RESTORE VERIFYONLY ... WITH CHECKSUM`, local
    pruning, off-box copy, and `Uploads` mirroring, record machine-wide status in
    `%ProgramData%\Modulus\backup-status.json` (`O_NOFOLLOW` reads; on a PC whose setup never
    created that file, the user's own `backup-status.json` in the app data folder instead, and
    readers take the newer of the two), clean stale `.partial`/`.tmp`
    artifacts, and reject `DataRoot` or unsafe remote/reparse paths as `backupCopyDir`. Orphan
    sweeps pair `withSweepGuard()` with SQL `sp_getapplock('file-sweep')`. Restores stage `.bak`
    files inside `Backups\Staging`, verify with `RESTORE VERIFYONLY ... WITH CHECKSUM`, validate
    the database identifier strictly (`^[A-Za-z0-9_]+$`), unconditionally re-apply bundled stored
    procedures (`forceReapplyProcs: true`), and prune unexpected triggers, views, synonyms, or
    rogue routines across `dbo`, `internal`, `app`, `auth`, and `audit`
    (`pruneRogueDatabaseObjects` in `electron/db-apply.ts`). Server containers run with a read-only
    root filesystem (`read_only: true`, `/app` owned by `root:nodejs`), dropped Linux capabilities
    (`cap_drop: [ALL]`, `no-new-privileges:true`), optional `clamd` sidecar (`av` profile),
    cleaned `scripts/backup.sh` staging artifacts (`trap ... EXIT`), and `tar --no-same-owner
    --no-same-permissions` in `scripts/restore-files.sh`.
  - **Least-privilege SQL split:** elevated `electron/setup/provision.ps1` pre-creates the
    database (`READ_COMMITTED_SNAPSHOT ON`), strips `dbcreator`/`sysadmin` from `pm_app` and grants
    it `CREATE ANY DATABASE` on its own (leaving it DB owner of only its own database for schema
    migrations, backup and restore; `RESTORE VERIFYONLY`, `FILELISTONLY` and `HEADERONLY` all
    demand that permission, while `dbcreator` would also carry `ALTER ANY DATABASE`), and provisions
    `pm_web` (stored in optional `sqlWeb` inside `machine.json`, preserving `schemaVersion: 1`) in
    `app_executor` with `EXECUTE` on `SCHEMA::dbo` only for the Next.js server runtime. Internal
    helper procedures and `usp_Licence_Save` live in `SCHEMA::internal` (never granted to
    `app_executor`).
  - **Runtime & supply-chain integrity:** Electron fuses lock down the runtime (`runAsNode: false`,
    `onlyLoadAppFromAsar: true`, `enableEmbeddedAsarIntegrityValidation: true`,
    `enableCookieEncryption: true`, `grantFileProtocolExtraPrivileges: false`, CLI inspect and
    `NODE_OPTIONS` disabled). A build-sealed SHA-256 integrity manifest inside `app.asar` covers
    unpacked `resources/db/**`, `resources/standalone/**`, and `resources/app-update.yml`, and is
    verified before database schema apply, `argon2` load, and Next.js startup. The Next.js server
    runs inside an Electron `utilityProcess` with a strict OS env allowlist, binds `127.0.0.1:0`
    directly, checks exact `Host`, and requires a per-launch 256-bit `X-Modulus-Desktop-Token` +
    boot nonce.
  - **Fail-closed auto-updates:** the update feed URL and publisher subjects are baked inside
    `app.asar`. Updates fail closed on Authenticode `Status === 'Valid'`, matching baked publisher
    subject, and PE `ProductVersion`/`FileVersion` strictly greater than the running version—both
    on download and again immediately before `quitAndInstall()`.
  - **Shared-PC licence & destructive-action gates:** per-user licence state is tracked in
    `app.LicenceUserState` alongside an atomic DPAPI-protected state file with HMAC sealing and
    server proof-of-possession. Tray *Restore from backup…* requires interactive Modulus Admin
    credential verification, and copying `.bak` files outside `%ProgramData%` is opt-in.
- **Explicitly outside the app's boundary on a shared PC:**
  - Local Windows Administrators or `SYSTEM`, and any malicious local Windows account reading
    `machine.json`, inspecting its own or an unlocked sibling Windows session's local process
    memory, or querying SQL Server locally with credentials readable by desktop runtime accounts.
  - Because the desktop edition executes locally under the signed-in Windows account against a
    local SQL Server Express instance, **the PC remains the confidentiality trust boundary**.
    Organisations that require strict per-user data isolation MUST deploy the **Server edition**.

## Consequences

- The office has to pick an edition and, for the server, a host and an owner. The runbook
  names the three operator duties: run the stack, run the backup, test a restore quarterly.
- No secret or token for a package registry; backups need only a directory and, optionally,
  the operator's own upload tool and its credentials, which stay on the host.
- PLAN.md §5 and §8, STANDARDS §4, SECURITY.md "Secrets" and "Vulnerability management",
  README and `.env.example` are corrected to GitHub Actions and this backup design.
- Multi-instance deployment is out of scope for the current single-host Docker topology;
  revisiting it would reopen ADR-0031 (shared limiter store) and adopt the `StorageAdapter`
  Amazon S3 General Purpose + SSE-KMS (Bucket Key) + S3 VPC Gateway Endpoint + GuardDuty
  Malware Protection for S3 architecture recorded in ADR-0026 (preferred over Amazon EFS,
  Amazon S3 Files, and Amazon FSx to avoid POSIX symlink/rename races, high per-GB cost,
  and lack of native event-driven malware scanning). No AWS SDK or live AWS resources are
  provisioned in this repository; unit tests remain 100% offline.
