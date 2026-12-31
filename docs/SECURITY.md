# Security Design & Management

Authoritative security reference for the Project Manager rebuild.
Roles/permissions matrix: [`PLAN.md`](PLAN.md) §9. Runtime pieces land with
modules 3 (auth) and 22 (admin); the platform pieces below are live from the
foundation module.

## Authentication & sessions (implemented in module #4 — ADR-0017)

- **Auth.js v5** (`next-auth@5.0.0-beta.32` — v5 has no stable release; the
  beta line is what Auth.js documents for v5, recorded in ADR-0014) credentials
  provider. `authorize()` is the single gatekeeper: IP rate limit → user lookup
  → lockout check → argon2id verify → audit. Every failure path returns the
  SAME generic message; username existence is never revealed
  (`usp_User_GetByUsername` returns an empty set for unknown users, no THROW).
- Password hashing: **argon2id** (`argon2@0.44`, m=19456 KiB, t=2, p=1 —
  STANDARDS §4); stored in `auth.User.PasswordHash`, returned ONLY by
  `usp_User_GetByUsername`, never logged or audited.
- Password policy: min 12 / max 128, no composition rules, denylist
  (`src/lib/auth/password-denylist.ts`; only 12+-character entries can ever
  match under the length rule, so the set holds exactly the 12+-character
  subset). The denylist is the verified SecLists top-10k extraction (issue
  #27): source
  `Passwords/Common-Credentials/xato-net-10-million-passwords-10000.txt`
  (the renamed successor of `10-million-password-list-top-10000.txt`),
  sha256 `c63d5e4ccc31344d662583cc39ca4bd5bd20517ff1d24501f0c4e0c22d9b722a`,
  fetched 2026-09-16 by the `denylist:generate` CI job (opt-in via a
  `[denylist]` commit flag) — 24 SecLists entries + 24 project starter
  additions, committed in `src/lib/auth/password-denylist.data.ts`. The
  subset is tiny (<1 KB), so it ships in the shared client/server policy
  module — no server-only split needed.
  **Attribution:** the denylist data derives from
  [SecLists](https://github.com/danielmiessler/SecLists) by Daniel Miessler
  and Jason Haddix, MIT licence
  (<https://github.com/danielmiessler/SecLists/blob/master/LICENSE>).
- **JWT sessions** (encrypted, `AUTH_SECRET` ≥ 32 random bytes env-only,
  `MAX_SESSION_LIFETIME_SECONDS` = 30 days `maxAge` paired with an 8 h default
  per-user idle timeout per [ADR-0057](adr/ADR-0057-idle-sign-out.md),
  `SameSite=Lax`/`HttpOnly`/`Secure` Auth.js defaults) with a
  **SessionVersion revocation stamp**: `src/lib/auth/provider.ts` re-checks the
  DB value on every request, so password change / role change / deactivation /
  `usp_User_BumpSessionVersion` revoke all outstanding sessions immediately.
  No DB session table (ADR-0017 records the trade-off).
- Login rate limiting ([ADR-0031](adr/ADR-0031-request-gate-internal-routes-and-throttling.md)):
  per-user lockout with exponential backoff (30 s·2^n from the 5th consecutive
  failure, capped at 30 min, `usp_User_RecordLoginAttempt`) is the primary
  control; the SQL fixed window (`auth.LoginAttempt`, `usp_LoginAttempt_Record`,
  atomic `MERGE WITH (HOLDLOCK)` + indexed self-purge outside the transaction)
  is 5/min per known client IP and a shared 60/min plus per-username composite
  sliding limit when no client IP is known (`TRUSTED_PROXY_COUNT=0`). Client IPs
  are resolved right-to-left (`addrs[addrs.length - TRUSTED_PROXY_COUNT]`) via
  `src/lib/net/client-ip.ts` with syntax/length validation and proxy anomaly
  logging. Argon2id hash verification and generation run behind an in-process
  concurrency semaphore (`src/lib/auth/password.ts`) so bursts fail fast with
  bounded CPU/memory. An unknown username is verified against a dummy argon2id
  hash so timing does not reveal it.
- Throttling (ADR-0031): Server Actions 240/min/user (`action()` returns
  `RATE_LIMITED`), CSV/PDF exports & print pages 20/min/user plus export
  concurrency semaphores (`src/lib/export-limit.ts`), uploads 30/min/user,
  downloads 120/min/user, and reads 600/min/user in-process 2-bucket sliding
  windows with O(1) bounded LRU eviction (`src/lib/rate-limit.ts`);
  `RATE_LIMIT_*_PER_MINUTE` tunes them (`0` is refused in `NODE_ENV=production`
  unless `ALLOW_UNLIMITED_RATE_LIMITS=true` is set). `PdfWriter` enforces bounded
  pages (500) and byte size (20 MB). Internal `/api/internal/todo-alerts/dispatch`
  enforces SHA-256 `timingSafeEqual`, bad-token IP rate limiting, single-flight
  locking, bounded batch size, 5 s Web Push timeouts, and permanent error retirement.
- All auth and privilege events audit-logged: Login, LoginFailed (incl. unknown
  usernames without an EntityId, and locked desktop admin attempts),
  LoginRateLimited (throttled per IP), Logout, PasswordChanged,
  ChangePasswordFailed, SessionRevoked, BootstrapAdmin, and DesktopRestore
  (never logging hashes).
- Seeded admin has `MustChangePassword = 1`; the proxy forces
  `/change-password` (the flag travels in the JWT — edge-safe) until a
  policy-compliant password is set, which also rotates SessionVersion.

## Authorization (RBAC)

- Two layers (ADR-0021; the single policy is `src/lib/auth/rbac.ts`, source
  PLAN.md §9):
  - **Global role** Admin / User (`auth.Role`, 1:1 on the user).
  - **Per-project access level** Viewer / Contributor / Manager on the user's
    team row (`app.ProjectAssignee.AccessLevel`). Admins hold Manager
    everywhere; a User only reaches projects they are on.
- Enforced in three layers:
  1. Route guard — `src/proxy.ts` + protected layouts redirect
     unauthenticated/unauthorised users.
  2. Server-action guard — every action asserts the required permission before
     calling a repository.
  3. Stored-proc guard — every project-scoped proc takes `@ActorUserId` (never
     a role) and calls `dbo.usp_Project_AssertAccess @MinLevel` (FORBIDDEN_ROW
     50003), then mutations write `audit.AuditLog`. Pages render missing and
     inaccessible records alike as not found.
- Per-person overrides (ADR-0024, `app.ProjectPermissionOverride`): a project Manager
  can grant or revoke create/update/delete per section for one member. The procs
  decide (`usp_Permission_Require`; every write check names its `@Permission`). An
  override applies only to members of the project, never to the charter or team, and
  nobody can set their own. Every change is audited.
- Managed dropdown lists (ADR-0022): only Admins edit list values
  (`admin:lookup-lists`, `usp_LookupList_Set`); every Create/Update proc re-checks
  values server-side (`usp_LookupList_AssertLabel` / `AssertOption`).

## Input/output safety

- **Stored procedures only** — no inline SQL anywhere. Enforced by ESLint
  (`no-restricted-syntax` on `.query()`/`.batch()`) and a guardrail unit test
  (`src/tests/no-inline-sql.test.ts`) that fails CI on raw SQL in `src/`.
- zod validation at every boundary (env, server actions, repository inputs,
  proc outputs).
- React output encoding; rich text sanitised server-side before storage and
  again on render ([ADR-0025](adr/ADR-0025-rich-text-editor-and-sanitiser.md):
  sanitize-html allow-list in `src/lib/rich-text/sanitize.ts`, applied by
  `richTextSchema` inside `action()` and by `RichTextView`). HTML is injected
  only by `RichTextView` and the theme script (guardrail
  `src/tests/rich-text-boundaries.test.ts`).
- File uploads (module 16, [ADR-0026](adr/ADR-0026-file-storage.md)):
  - Types are decided by magic bytes and structural inspection (`src/lib/files/sniff.ts`):
    OOXML ZIPs normalize path separators, reject `vbaProject.bin` (with `/` or `\`),
    macrosheets, ActiveX/OLE parts, `TargetMode="External"` relationships, `<!DOCTYPE`/
    `<!ENTITY`, Zip64/multi-disk/EOCD anomalies, and decompression bombs; `.msg` validates
    OLE CFBF MAPI directory streams (rejecting `.msi`/`.doc`/`.xls` confusion); PNG, JPEG,
    GIF, and WebP headers enforce bounded pixel dimensions (`<= 8192 px` per side, `<= 32 MP`).
    The extension must agree; the 25 MB cap (10 MB for note images) and `Content-Length`
    re-read exactness / idle + total upload timeouts are enforced while streaming; per-project quota
    requires a positive `@QuotaBytes` under `sp_getapplock` (`50006`), isolating project-less uploads
    per uploader (`file-quota:user:<ActorUserId>`).
  - Bytes live outside the web root and SQL, named by SHA-256 in `UPLOADS_DIR` by
    `src/lib/files/store.ts`; stored paths
    are CHECK-constrained to the hash shape and verified against `storagePathOf(Sha256)` on
    download, using `O_NOFOLLOW` / `lstat` ancestor checks to block symlink and NTFS junction
    traversal. Names strip separators, control/BiDi/invisible format characters, lone
    surrogates, and prefix Windows reserved device names, with UTF-16 surrogate-safe
    truncation in both TypeScript and SQL `usp_*_RenameFile`.
  - Orphan file cleanup (`commitUpload(...).settle(false)`) deletes newly
    committed bytes when metadata persistence fails. `sweepOrphanFilesAction`, the
    token-authenticated internal maintenance route `/api/internal/files/sweep`
    (`FILES_SWEEP_TOKEN`), and the desktop idle maintenance timer share single-flight
    locking (`withSweepGuard`), SQL `sp_getapplock` (`file-sweep`), safe crashed-`.sweep`
    recovery, empty shard pruning, and `Sweep` audit rows (`usp_FileAttachment_RecordSweepAudit`).
    Note inline images (`app.NoteFile.IsInline`) are pruned automatically with audit rows on page
    update/delete; leaving an existing project (to another project or `ProjectId = NULL`) requires
    `Manager` + `daily-activities:delete` on the source project, while linking a project-less
    activity into a project requires `Contributor` + `daily-activities:create` on the destination
    (`usp_DailyActivity_SetProject` / `usp_DailyActivity_Update`). Soft-deleted projects fail closed
    across `ufn_AccessLevel_Resolve` (even for Admins) and cascade soft-deletes with
    `app.FileAttachment` audit rows.
  - `POST /api/files`: the owner's access proc and a free-space floor BEFORE
    the body is read. Viewers and outsiders get 404.
  - `GET` / `HEAD /api/files/<id>`:
    - the owner's read check, with 404 for anything not visible;
    - inline image requests (`?inline=1` or `Sec-Fetch-Dest: image`) enforce `IMAGE_MIME_TYPES`
      so non-image attachments cannot render inline;
    - `HEAD` validates metadata and on-disk integrity without streaming the body;
    - `GET` checks `lstat` size, `StoragePath === storagePathOf(Sha256)`, and SHA-256 while
      streaming so changed bytes never arrive complete;
    - headers: `Content-Disposition: attachment` (RFC 8187 name), `nosniff`,
      `no-store`, `Accept-Ranges: none`, `Cross-Origin-Resource-Policy: same-origin`,
      and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`
      (matched on CSV/PDF export routes).
  - AV scanning (`src/lib/files/scan.ts`): supports `AV_MODE=clamd|defender|disabled`
    (`clamd` TCP `INSTREAM` for server/Docker, Microsoft Defender `MpCmdRun.exe` for
    desktop), failing closed (`503`) in production when no scanner is available unless
    explicitly overridden with `AV_ALLOW_UNSCANNED=true`. The desktop app sets it: Defender
    cannot scan on a PC protected by another antivirus, which checks files itself. Malware that
    a scan does find is refused whatever the setting. Refusals and tamper events emit
    structured telemetry via `logRefusal("files", ...)`.
- Only `/api/files` and `/api/internal` sit outside `src/proxy.ts` (verified by
  `src/tests/security-guardrails.test.ts`):
  - Every `/api/files` route is outside the proxy (so uploads can stream) and
    is built with `fileRoute`. That applies the proxy's gate: same-origin
    (honouring the right-most `TRUSTED_PROXY_COUNT` hops for forwarded headers)
    for anything but GET/HEAD, a session (refused while a password change is
    pending), per-user sliding-window upload/download throttling, and the
    write-mode licence check. A guardrail test fails any route file there that is not.
  - Every `/api/internal` route (e.g. `/api/internal/todo-alerts/dispatch`) is
    outside the proxy so machine-to-machine schedulers can call it without a
    session cookie; it enforces SHA-256 `timingSafeEqual` bearer-token
    authentication, bad-token IP rate limiting, and single-flight locking.
- Safe logging (`src/lib/log.ts` & `electron/log.ts`): structured logging
  neutralizes CWE-117 log injection (newlines, Unicode line separators, ANSI
  CSI/OSC escapes), masks credentials/tokens/connection strings/user profile
  paths (CWE-532), and throttles hot error paths (CWE-400).

## Security headers

- Per-request **nonce-based CSP** (`script-src 'self' 'nonce-…'
  'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`,
  `upgrade-insecure-requests`) set in `src/proxy.ts`.
- HSTS (`includeSubDomains; preload`) **production only**; X-Frame-Options
  DENY; nosniff; Referrer-Policy strict-origin-when-cross-origin;
  Permissions-Policy denies camera/microphone/geolocation.

## Reverse proxy & edge hardening (Server edition — ADR-0032)

Bind the Next.js container to `127.0.0.1:3000:3000`, set `AUTH_URL` to the public
`https://` origin, and set `TRUSTED_PROXY_COUNT` to the exact hop count so
`resolveTrustedIp()` (`addrs[addrs.length - TRUSTED_PROXY_COUNT]`) and
`isSameOrigin()` ignore spoofed client prefixes:

- **Nginx (`TRUSTED_PROXY_COUNT=1`):** terminate TLS on 443 and forward to
  `http://127.0.0.1:3000` with:
  ```nginx
  proxy_set_header Host $http_host;
  proxy_set_header X-Forwarded-Host $http_host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  ```
- **Caddy (`TRUSTED_PROXY_COUNT=1`):** Caddy terminates TLS and appends the
  connecting peer IP to `X-Forwarded-For` (stripping untrusted client entries by
  default):
  ```caddyfile
  app.example.com {
    reverse_proxy 127.0.0.1:3000
  }
  ```
- **AWS CloudFront → ALB (`TRUSTED_PROXY_COUNT=2`):** CloudFront appends the
  viewer IP (hop 2) and the ALB appends the CloudFront edge IP (hop 1), so
  `addrs[addrs.length - 2]` selects the real viewer IP:
  - **Origin ingress lock:** restrict the ALB security group inbound `443`
    exclusively to the AWS-managed CloudFront prefix list
    `com.amazonaws.global.cloudfront.origin-facing`.
  - **Origin secret header:** inject a rotated custom header at CloudFront
    (e.g. `X-Origin-Verify` from Secrets Manager) and require an exact header
    match on the ALB HTTPS listener rule (default action `403`).
  - **Edge rate limits & DDoS:** attach an **AWS WAFv2** Web ACL (`CLOUDFRONT`
    scope) with AWS Managed Rules (`AWSManagedRulesCommonRuleSet`,
    `AWSManagedRulesKnownBadInputsRuleSet`,
    `AWSManagedRulesAmazonIpReputationList`) and per-IP **rate-based rules**
    protecting `/login`, `/api/auth/*`, and `/api/files*`, backed by **AWS
    Shield Advanced** on the CloudFront distribution and ALB.
  - **Encrypted telemetry & alarms:** send CloudFront, ALB, WAFv2, and
    CloudTrail logs to S3 encrypted with **SSE-KMS**, scoping both bucket and
    KMS key policies with `aws:SourceArn` and `aws:SourceAccount` conditions to
    block confused-deputy log writes, and attach CloudWatch Metric Filters +
    Alarms for WAF blocks, origin-verify `403`s, 5xx spikes, and KMS/S3 policy
    changes.

## Audit logging

- `audit.AuditLog` (actor, action, entity, entity id, before/after JSON, optional
  IP via `@IpAddress`, UTC timestamp) is written by mutating domain procs;
  `@IpAddress` is recorded across auth, user/role/admin, project
  assignee/permission (`usp_ProjectAssignee_Set`, `usp_ProjectPermission_Set`),
  idle-timeout (`usp_UserPreference_SetIdleTimeout`), and desktop
  restore/admin-verification procs, indexed for action, IP, actor, and time
  filters in `Settings > Audit log` (migration 113). Desktop backup runs and
  copy status are persisted machine-wide in `%ProgramData%\Modulus\backup-status.json`
  (`electron/backup-status.ts`, read with `O_NOFOLLOW`, shown in `Settings > Backup status`;
  the user's own copy in the app data folder stands in where setup never created that file),
  desktop restores are audited via `DesktopRestore` (`usp_Audit_Insert`), and CI
  backup/restore rehearsals run via `.github/workflows/backup.yml`.

## Secrets management

- Production secrets live in the host's `.env` (server edition) or
  `%ProgramData%\Project Manager\machine.json` (desktop; readable only by SYSTEM,
  Administrators and the dedicated local access group, ADR-0080; parent directory and file
  ownership plus reparse points are verified before reading; `Uploads` uses split
  directory/file inheritance plus explicit `OWNER RIGHTS` (`S-1-3-4`) rules blocking `BUILTIN\Users`
  and blocking unprivileged `WriteAttributes` / `Delete` / implicit `WRITE_DAC` / NTFS junction
  creation on subdirectories; `Backups` restricts approved standard users to `ReadAndExecute`
  so tray backup copies work without `.bak` tampering; and `Backups\Staging` is restricted
  exclusively to `SYSTEM`, `Administrators`, and the SQL Server service account). Desktop `.bak`
  restores stage copies inside `Backups\Staging`, verify with `RESTORE VERIFYONLY ... WITH
  CHECKSUM`, unconditionally re-apply bundled stored procedures (`forceReapplyProcs: true`), and
  prune unexpected triggers, views, synonyms, or rogue routines across `dbo`, `internal`, `app`,
  `auth`, and `audit` (`pruneRogueDatabaseObjects`) after restore. CI uses throwaway values on
  ephemeral containers and, where a real one is needed, GitHub Actions secrets
  (`MSSQL_SA_PASSWORD` for the backup rehearsal). The repo contains
  `.env.example` placeholders only; `.gitignore` excludes `.env*`; GitHub secret
  scanning is on for the repository.
- The server edition's app connects as `pm_web` (ADR-0033): a SQL login whose
  only right is EXECUTE on schema `dbo` through the role `app_executor`, so it
  can run the procs and cannot read, change or define a table itself.
  `scripts/db-apply.sh` creates it from `DB_APP_USER` / `DB_APP_PASSWORD` and
  fails when it holds anything more; CI runs the proc checks and Playwright as
  that login; CI runs the proc checks and Playwright as that login. `sa`
  (`MSSQL_SA_PASSWORD`, or `DB_ADMIN_USER` / `DB_ADMIN_PASSWORD`) is used only by
  the operator's scripts. On the desktop edition, elevated provisioning
  pre-creates the database, scopes `pm_app` to `db_owner` of only its own
  database (no `dbcreator`, no `sysadmin`, plus `CREATE ANY DATABASE`, which
  `RESTORE VERIFYONLY` and `FILELISTONLY` require) for migrations, backups and
  restores,
  and provisions `pm_web` (stored in optional `sqlWeb` inside `machine.json`,
  preserving `schemaVersion: 1`) in `app_executor` (`EXECUTE` on `SCHEMA::dbo`
  only) for the Next.js web runtime. Internal-only helpers and `usp_Licence_Save`
  live in `SCHEMA::internal`, which is never granted to `app_executor`.

## Vulnerability management (automatic)

- `.github/workflows/security.yml`: **CodeQL** weekly and on every push to
  develop/main; `npm audit --audit-level=high` fails the workflow on a high or
  critical advisory (no `|| true`).
- `.github/dependabot.yml`: weekly npm and GitHub Actions PRs against develop
  (minors and patches grouped, majors by hand per ADR-0014); security PRs as
  advisories land.
- Supply chain: every third-party action is pinned to a commit SHA; the default
  `GITHUB_TOKEN` is read-only at workflow level (CodeQL adds
  `security-events: write`, the desktop release job its own `contents: write`).
  Desktop releases are signed with a publicly trusted certificate (Microsoft
  Artifact Signing, or an OV certificate as the fallback), packaged under strict
  Electron fuses (`runAsNode: false`, `onlyLoadAppFromAsar: true`,
  `enableEmbeddedAsarIntegrityValidation: true`), and embed a build-time
  SHA-256 manifest of unpacked `resources/db`, `resources/standalone` and
  `resources/app-update.yml` plus the baked update feed URL and publisher
  subjects inside `app.asar`. Every installed app verifies Authenticode status,
  signer subject and PE version anti-downgrade (`> current`) both on download
  and immediately before `quitAndInstall()` ([ADR-0034](adr/ADR-0034-desktop-update-signing.md)):
  writing a GitHub release is not enough to put code on a PC, the signing
  identity is. The signing secrets live in the `desktop-release` environment,
  limited to develop. Until they exist the release job builds unsigned with a
  warning; protected branches and the two-maintainer release rule remain the only
  control until then.
- Playbook: security PRs are reviewed/merged first; a red develop run from a
  security workflow blocks releases to main.

## Operator runbook: reset a password or unlock an account (until module 22)

On the desktop, a lost administrator password has its own way back on the sign-in page
(ADR-0101). Otherwise, on the host (server edition) or the PC (desktop):

1. Hash the new password without putting it on a command line:
   `NEW_PW='<password>' node scripts/hash-password.mjs NEW_PW` (any machine
   with Node and the `argon2` package).
2. Apply it with the proc, which also clears the lockout, forces a change at
   next login and revokes every session (`SessionVersion + 1`):

   ```sql
   DECLARE @UserId INT = (SELECT UserId FROM auth.[User] WHERE Username = N'<username>');
   EXEC dbo.usp_User_SetPassword @UserId = @UserId, @PasswordHash = N'<hash>',
        @MustChangePassword = 1, @ActorUserId = <acting admin's UserId>;
   ```

   To unlock without changing the password:
   `UPDATE auth.[User] SET FailedLoginCount = 0, LockedUntilUtc = NULL WHERE UserId = @UserId;`
   To sign someone out everywhere:
   `EXEC dbo.usp_User_BumpSessionVersion @UserId = @UserId, @ActorUserId = <acting admin's UserId>;`
   (the actor id is what the audit row records).
3. Tell the person the temporary password out of band; the proxy forces
   `/change-password` on their next login.

## Admin module (security management UI — module 22)

Users & roles CRUD, permission assignment, audit-log viewer with filters,
backup status panel, forced password reset, session revocation, settings.
