# Engineering Standards — Project Manager rebuild

**This document is the constitution.** Every module session (issues #3–#24) complies
with it; sessions may improve on it via ADR + MR, never silently deviate. Each rule
below is: decision → rationale → example. Decisions originate in `docs/adr/` (linked).
Companion documents: `LESSONS.md` (root — mandatory session operating rules; read it
FIRST, before anything else), `AGENTS.md` (operating manual),
`docs/MODULE-BLUEPRINT.md` (the per-module recipe), `docs/PLAN.md` (product plan),
`docs/SECURITY.md`.

Rule keywords: **MUST / MUST NOT** are enforced (lint, guardrail test, CI or review
gate); **SHOULD** requires a written justification in the MR to break.

---

## 1. Architecture ([ADR-0001](adr/ADR-0001-module-architecture.md))

### 1.1 Feature-sliced modules

Every domain module MUST live in `src/modules/<module>/`:

```
src/modules/suppliers/
  actions/        create-supplier.ts, update-supplier.ts, delete-supplier.ts
  components/     supplier-form.tsx, supplier-card.tsx, supplier-columns.tsx
  schemas/        supplier.ts   (zod input + row schemas, shared client/server)
  repository/     suppliers.ts  (execProc calls only)
  queries/        list-suppliers.ts, get-supplier.ts (Server Component reads)
```

`src/app/(app)/<module>/` holds thin routes only (`page.tsx`); shared loading
skeletons (`src/app/(app)/loading.tsx` -> `PageSkeleton`) and route error
boundaries (`RouteErrorView`) live at the shell level rather than duplicated per
route. All real domain code is in the module slice. Rationale: modules built by
independent sessions stay navigable and uniform.

### 1.2 Rendering and mutations

- Server Components by default. `"use client"` MUST sit as low in the tree as
  possible and only where state/effects/events require it.
- All mutations MUST be Server Actions created with the `action()` wrapper (§3).
  Route Handlers are allowed only for file downloads, report exports, webhooks and
  Auth.js routes.
- Reads happen in Server Components via `queries/` → repository → proc. The client
  does not fetch ad-hoc CRUD APIs; only explicitly sanctioned Route Handlers
  (`/api/health`, `/api/due-alerts`, `/api/files/*`, `/api/heartbeat`, `/api/push/*`,
  `/api/calendar/*`, `/api/transfer/*`, and report exports) are called over HTTP.

### 1.3 Cache revalidation

- After a successful mutation the wrapper revalidates what the handler declares:
  `revalidatePath("/suppliers")` for list-shaped changes; tag targets update via
  `updateTag` when a cross-module read is tagged (tag names = module keys) — the
  immediate read-your-writes call, not Next 16's stale-while-revalidate
  `revalidateTag(tag, profile)`.
- Dynamic pages that read session/headers stay dynamic; do not fight the router with
  manual `router.refresh()` — return the right revalidation from the action.

### 1.4 Forbidden list (MUST NOT — enforced)

| Forbidden | Enforcement |
|---|---|
| Inline SQL, `.query()`, `.batch()`, importing `mssql` outside `src/lib/db.ts` | ESLint + `no-inline-sql` + `db-gateway` guardrail tests |
| `any` (explicit or implicit), `@ts-ignore`/`@ts-expect-error` without an issue link | typecheck + `eslint-config-next/typescript` |
| Unhandled promises (`floating` awaits in actions/repositories) | review gate; wrap in the action pattern |
| `fetch()` to the app's own routes for data | review gate (grep in DoD) |
| Client-side secrets, `NEXT_PUBLIC_` secrets, secrets in the repo | Secret Detection + review |
| Helper text, tooltips, onboarding hints, placeholder-as-label (exceptions: §5.1) | UX §5 + review gate |
| Ad-hoc toasts/dialogs/lists (bypassing shared primitives) | review gate |
| `confirm()`/`alert()`/`prompt()` | ESLint `no-alert` (foundation config) |
| New runtime dependency without an ADR | review gate + Dependabot PR review |
| Weakening/removing a guardrail test or assertion to make CI pass | review gate; reverts the MR |

---

## 2. Data layer ([ADR-0002](adr/ADR-0002-stored-procedure-only-data-access.md), [ADR-0011](adr/ADR-0011-soft-delete-concurrency-audit-columns.md), [ADR-0012](adr/ADR-0012-proc-error-contract.md), [ADR-0016](adr/ADR-0016-list-proc-contract.md))

### 2.1 Objects and naming

- Tables: PascalCase singular (`app.Supplier`), PK `<Entity>Id INT IDENTITY`.
  Schemas: `app` (domain), `auth` (identity), `audit` (audit trail).
- Procs: `usp_<Entity>_<Verb>` — verbs `Create`, `GetById`, `List`, `Update`,
  `Delete`, plus business verbs (`Search`, `Snooze`, `Reorder`, `GanttData`…).
  One file per proc: `db/procs/<entity-kebab>/usp_<Entity>_<Verb>.sql`, always
  `CREATE OR ALTER`, header comment stating purpose, params and search columns.
- Migrations: `db/migrations/NNN_description.sql`, strictly increasing NNN, applied
  once and recorded in `app.SchemaMigrations` by `scripts/db-apply.sh`. A merged
  migration is immutable — fix forward with a new one.
- Seeds: `db/seed/NNN_entity.sql`, idempotent (`MERGE` or `IF NOT EXISTS`), data
  taken ONLY from `docs/source/analysis/access-database.md` §4.
- Inline table-valued functions shared by procs: `ufn_<Entity>_<Noun>` (e.g.
  `ufn_AccessLevel_Resolve`, `ufn_Permission_Overrides`), one per file in the folder of
  the entity they serve. `scripts/db-apply.sh` applies files in sorted path order, so a
  function's folder must sort before its callers' folders (hence `access-level/`).
- Vocabularies are managed dropdown lists ([ADR-0022](adr/ADR-0022-managed-lookup-lists.md)): keys `<entity>.<field>`
  (`project.status`), values in `app.LookupOption`, never CHECK constraints or code
  enums. Discriminators the code branches on (to-do `ProjectOrActivity`, alert
  `RepeatUnit`) stay CHECKs.

### 2.2 Standard entity table shape

```sql
CREATE TABLE app.Supplier (
    SupplierId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Supplier PRIMARY KEY,
    ProjectId     INT NOT NULL CONSTRAINT FK_Supplier_Project REFERENCES app.Project(ProjectId),
    SupplierName  NVARCHAR(255) NOT NULL,
    -- … domain columns …
    IsDeleted     BIT NOT NULL CONSTRAINT DF_Supplier_IsDeleted DEFAULT 0,
    DeletedAtUtc  DATETIME2 NULL,
    DeletedBy     INT NULL,
    CreatedAtUtc  DATETIME2 NOT NULL CONSTRAINT DF_Supplier_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
    CreatedBy     INT NOT NULL,
    UpdatedAtUtc  DATETIME2 NULL,
    UpdatedBy     INT NULL,
    RowVer        ROWVERSION
);
CREATE INDEX IX_Supplier_ProjectId ON app.Supplier (ProjectId, IsDeleted) INCLUDE (SupplierName);
```

- **Soft delete** for user-created entities; hard delete only for child rows removed
  with their parent and via the Admin purge (module #23). Unique constraints on
  soft-deletable tables are filtered unique indexes (`WHERE IsDeleted = 0`).
- **Optimistic concurrency**: `RowVer ROWVERSION` on every entity; update/delete procs
  take `@RowVer BIGINT` and `THROW 50002, 'CONFLICT:…', 1` on mismatch. Get/List return
  `CAST(RowVer AS BIGINT) AS RowVer`.
- **Audit columns** as above on every entity table.

### 2.3 List proc contract (every list module)

Exact signature and behaviour per [ADR-0016](adr/ADR-0016-list-proc-contract.md):
`@ActorUserId, @ProjectId=NULL, @Search=NULL, @SortBy=NULL, @SortDir='asc', @Page=1,
@PageSize=25` (+ NULLable module filters); returns one result set with
`TotalCount = COUNT(*) OVER ()`; `OFFSET…FETCH`; `@SortBy` whitelisted via `CASE`
(never dynamic SQL); `IsDeleted = 0` always. Every whitelisted sort column is backed by
an index for the common path (usually `(ProjectId, IsDeleted) INCLUDE (…)`).

`@Search` is neutralised before it reaches the predicate, because `%`, `_` and `[` are T-SQL
wildcards: `SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'),
N'_', N'\_'), N'[', N'\[');` and every predicate ends `… ESCAPE N'\'`. A search for "50%" or "a[1]"
must find those strings, not everything. `src/tests/list-search-escape.test.ts` enforces this for
every proc that searches.

List procs that feed a datasheet also return, per row, `ActorAccess` (the actor's
level on the row's project, [ADR-0023](adr/ADR-0023-dataview-datasheet-mode.md)) and `ActorGrants` / `ActorRevokes` (the
actor's per-person overrides for the module, [ADR-0024](adr/ADR-0024-per-person-permission-overrides.md)). Cross-project lists also
return `ProjectName` and take `@WithoutProject`.

### 2.4 Mutations, transactions, audit

- Mutation procs take `@ActorUserId INT` (required), write the domain change AND the
  `audit.AuditLog` row (Action, EntityName, EntityId, BeforeJson/AfterJson via
  `FOR JSON PATH`) **in the same transaction** (`SET XACT_ABORT ON; BEGIN TRAN … COMMIT`).
- Multi-proc workflows use `withTransaction()` + `execProcTx` in the repository —
  never sequential auto-commit calls for related writes.
- Business failures use the THROW registry ([ADR-0012](adr/ADR-0012-proc-error-contract.md)):
  50001 `NOT_FOUND`, 50002 `CONFLICT`, 50003 `FORBIDDEN_ROW`, 50004 `VALIDATION`,
  50005 `DUPLICATE`, 50006 `QUOTA_EXCEEDED` ([ADR-0026](adr/ADR-0026-file-storage.md)),
  50007 `LIMIT_REACHED` ([ADR-0038](adr/ADR-0038-boards.md)). Example:
  `IF @@ROWCOUNT = 0 THROW 50001, N'NOT_FOUND:Supplier not found', 1;`

### 2.5 Typed result mapping

Repositories MUST zod-parse every recordset row (`rowSchema.parse(r)`) so DB drift
fails loudly at the boundary, and MUST expose plain typed functions —
no classes, no caching. Example: `src/modules/*/repository/`, pattern in
`src/modules/lookup-lists/repository/lookup-lists.ts`.

---

## 3. Server Action standard ([ADR-0003](adr/ADR-0003-typed-action-wrapper.md), [ADR-0015](adr/ADR-0015-auth-stub-contract.md))

Every mutation:

```ts
"use server";
export const createSupplier = action({
  name: "suppliers.create",
  schema: createSupplierInput,          // zod — the ONLY validation source
  permission: "suppliers:create",       // RBAC checked before the handler runs
  revalidate: ["/suppliers"],
  handler: async (input, ctx) =>
    suppliersRepo.create(input, ctx.session.userId), // proc audits the mutation
});
```

- Pipeline: parse → `requireSession()` → `can(role, permission)` → handler →
  map `AppError` → `ActionResult<T>`; revalidate on success. **Never throw to the
  client**; `redirect()` is the sanctioned exception.
- Row-level authorisation is ALSO enforced in the proc (`FORBIDDEN_ROW`) — the action
  layer is not the last line of defence.
- Role→permission matrix lives in `src/lib/auth/rbac.ts` only (source: PLAN.md §9).
  Sessions come from the Auth.js v5 provider (module #4; the ADR-0015 dev stub
  and its `AUTH_DEV_BYPASS` flag are gone); the contract in
  `src/lib/auth/types.ts` is final.

---

## 4. Security (bar: OWASP ASVS Level 2; see also docs/SECURITY.md)

- **Sessions**: Auth.js v5 credentials provider, JWT session strategy (encrypted,
  `AUTH_SECRET` ≥ 32 random bytes), idle sign-out per user (default 8 h, ADR-0057), session version stamp for
  server-side revocation (module #4). Passwords: **argon2id** (m=19456 KiB, t=2, p=1
  — OWASP baseline), min length 12, no composition rules, deny top-10k list.
- **Rate limiting** ([ADR-0031](adr/ADR-0031-request-gate-internal-routes-and-throttling.md)):
  login = per-user lockout with backoff (primary) + 5/min per known client IP
  (`addrs[addrs.length - TRUSTED_PROXY_COUNT]`), a shared 60/min window plus
  per-username composite sliding limit when no IP is known
  (`TRUSTED_PROXY_COUNT=0`); unknown usernames cost a dummy argon2id verify,
  and Argon2id calls run under a bounded concurrency semaphore. Server Actions
  240/min/user, exports & print SSR routes 20/min/user (plus export concurrency
  semaphore), uploads 30/min/user, downloads 120/min/user, and reads 600/min/user
  via 2-bucket sliding windows with O(1) bounded LRU eviction (`src/lib/rate-limit.ts`;
  single-instance app, no Redis), tuned by `RATE_LIMIT_*_PER_MINUTE` (`0` fails
  closed in `NODE_ENV=production` unless `ALLOW_UNLIMITED_RATE_LIMITS=true`).
- **CSRF**: Server Actions are protected by Next.js origin checks (POST +
  Origin/Host validation); custom Route Handlers that mutate MUST verify
  `Origin`/`Sec-Fetch-Site` themselves. `form-action 'self'` in CSP backs this up.
- **Headers**: per-request nonce CSP in `src/proxy.ts` (`strict-dynamic`, no
  `unsafe-inline` scripts) + HSTS (prod), `X-Content-Type-Options`, `frame-ancestors
  'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, minimal
  `Permissions-Policy` (next.config.ts). The e2e suite asserts the full header set
  (`e2e/security-headers.spec.ts`).
- **Validation**: zod at EVERY boundary — action inputs, env (`src/lib/env.ts`), URL
  list params (`src/lib/list-params.ts`), repository row parsing, webhook payloads.
- **Audit**: every mutation → `audit.AuditLog` (who, action, entity, id,
  before/after JSON, IP where available, UTC timestamp). Login/logout/failed-login
  audited from #4. Audit rows are append-only (no update/delete procs on `audit`).
- **Uploads** (module #22): sniff magic bytes (never trust extension/MIME), allowlist
  types, 25 MB cap, store outside web root under content-hash names, serve via
  authenticated handler with `Content-Disposition: attachment` + `nosniff`, AV-scan
  hook stub, quota per project. Implemented once ([ADR-0026](adr/ADR-0026-file-storage.md)):
  a module attaches files by adding an owner (link table + `usp_<Owner>_*File` procs +
  a registry entry) and rendering `<Attachments>` inside its sheet's form; it never
  handles bytes itself. Only `/api/files` and `/api/internal` sit outside
  `src/proxy.ts` (verified by `src/tests/security-guardrails.test.ts`):
  every method under `/api/files` uses `fileRoute(handler)` (same-origin,
  session, upload/download rate limit, and handler access check), and
  `/api/internal` routes verify their bearer token with `timingSafeEqual` and
  enforce IP rate limiting.
- **Secrets**: GitHub Actions secrets and the host's `.env` only; `.env.example`
  documents shape. No secret ever in code, logs or client bundles.
- **Logging**: structured server and desktop logs via `src/lib/log.ts` (`singleLine`,
  `redactSecrets`, `sanitizeUrlForLog`, `safeErrorMeta`, `createThrottledLogger`)
  without PII, credentials, raw stacks on unexpected paths, ANSI/newline
  injection (CWE-117), or unbounded log floods (CWE-400); log error codes and
  entity ids, never payloads. Security-sensitive procs accept `@IpAddress NVARCHAR(45)`
  and record it in `audit.AuditLog`.
- **Scanning** (`.github/workflows/security.yml`, `.github/dependabot.yml`): CodeQL
  weekly and on every push to develop/main; `npm audit --audit-level=high` fails the
  workflow; Dependabot opens weekly npm and Actions PRs (minors and patches grouped,
  majors by hand) and security PRs as advisories land; GitHub secret scanning on the
  repo. Every third-party action is pinned to a commit SHA; the default token is
  read-only.

---

## 5. UX/UI standard — clean UI, no hints ([ADR-0004](adr/ADR-0004-design-tokens-and-theming.md), [ADR-0010](adr/ADR-0010-detail-edit-pattern.md))

### 5.1 The no-hints rule

No helper text, no explanatory tooltips, no onboarding tours, no placeholder
instructions — anywhere. Clarity comes from: visible labels, sensible defaults,
logical grouping, empty states that state the one next action, and immediate
validation feedback. If a screen needs explanation, redesign the screen.

Five documented exceptions, all requested by the client:

- [ADR-0023](adr/ADR-0023-dataview-datasheet-mode.md): the datasheet's empty
  new-entry cells show ghost placeholders ("[New project name…]", from
  `messages.<module>.placeholders`). Every cell still has its own accessible name.
- [ADR-0042](adr/ADR-0042-toolbar-hover-hints.md): the rich-text editor's toolbar
  shows each control's name and shortcut on hover and keyboard focus ("Bold
  (Ctrl+B)"), built from its `aria-label` and `aria-keyshortcuts`. Names only,
  never instructions, and nowhere else.
- [ADR-0087](adr/ADR-0087-picture-markup.md) (client request, 2026-12-11): the notes picture
  editor's toolbar and its Shapes gallery show each control's or shape's name, and its key, on
  hover and keyboard focus, with the same `ToolbarHint` as ADR-0042. Names only. The same
  toolbar and gallery serve a drawing in text ([ADR-0088](adr/ADR-0088-drawings-in-text.md)), so
  they show their names there too.
- Client feedback on 1.0.12 (2026-10-26): a requirement on a WBS box keeps to one
  line, and hovering or focusing it shows its whole wording in a bubble. The
  bubble repeats the requirement, never explains it.
- [ADR-0099](adr/ADR-0099-permissions-window.md) (the permissions window design, 2026-12-18):
  in the project team's Permissions window, the same `ToolbarHint` names what a cell's ✕ / Auto /
  ✓ and a row's Full, Read and Hide do ("Allow View only"), says "Needs View" on a locked cell
  and "Has custom permissions" on a changed row's dot, and shows a cut-off section name in full.
  Short names of an effect, never instructions, and only in that window.

### 5.2 Design tokens

All visual values come from `@theme` tokens in `src/app/globals.css`: semantic colours
(light + dark, contrast-verified), spacing, radius, typography scale, motion
durations/easings, z-index scale. Components MUST use semantic tokens
(`bg-surface`, `text-ink-muted`, `border-line`, `bg-accent`…) — never raw palette
values or arbitrary hex. Dark mode is `html[data-theme="dark"]`, chosen
system/light/dark via `ThemeProvider`, applied pre-paint (no flash).

### 5.3 Layout rules

- Design at 360 px first; enhance upward (`sm/md/lg`). Test at 360/768/1280.
- Sizes have names, set once in `src/app/globals.css` and switched there for touch screens,
  windows under 768 px and paper ([ADR-0096](adr/ADR-0096-compact-sizes-everywhere.md)). Use the
  name, never a fixed height such as `min-h-10` (guardrail
  `src/tests/compact-ui-guardrails.test.ts`):

  | Name | Used for | Computer | Phone / touch |
  | --- | --- | --- | --- |
  | `min-h-control`, `size-control` | buttons, inputs, filters, tabs, menu items | 32 px | 40 px |
  | `min-h-mini`, `size-mini` | small actions inside a row | 28 px | 36 px |
  | `min-h-nav`, `text-nav` | left menu rows | 36 px, 13 px text | 44 px, 16 px text |
  | `h-shell`, `top-shell` | top header, and what sticks under it | 48 px | 56 px |
  | `p-pad`, `px-pad` | cards, panels, drawers, page edges | 12 px | 16 px |
  | `text-sm` | control, table and form text | 12 px | 14 px |
  | `text-base` | page titles | 14 px | 16 px |
  | `text-heading` | section titles | 13 px | 14 px |

  Table rows are 36 px (44 px on touch) unless the reader saved another height. Nothing anyone
  clicks is under 24 px. Long written text stays 14 px. A sheet of paper drawn on screen is marked
  `data-paper` and keeps the print text sizes.
- Buttons come from `Button` / `buttonClass`. Accent token: `#102542` light / `#a9c4e8` dark (WCAG
  AA-verified pairings in `src/app/globals.css`).
- Every list has one bar: `Toolbar` with search, filters, List / Grid (`Segmented`), then ⋮
  (`MoreMenu`) with Table layout, Full screen, Print and the list's own exports (`moreItems`).
- Actions are in view ([ADR-0097](adr/ADR-0097-actions-in-view.md)). A dropdown that shows a name or
  a value only picks one. New, Rename, the others and Delete, in that order, are buttons in the same
  row: `RowActions`, or `RecordSwitcher` when the row switches between records. What does not fit
  moves into the row's one ⋮, which never waits for a hover (guardrail
  `src/tests/actions-in-view-guardrails.test.ts`).
- Safe-area insets respected (`pb-[env(safe-area-inset-bottom)]` on bottom nav/sticky
  bars); PWA display standalone.
- ONE navigation pattern: desktop sidebar (≥ md: logo, New project,
  Dashboard/Projects/Daily activities/To-do lists/Reports, Settings + Logout pinned)
  and a hamburger drawer (< md, focus-trapped Sheet) — both rendered by
  `src/components/shell/`. The header shows the page title plus notifications bell,
  theme toggle and avatar menu.
- ONE page anatomy: `PageHeader` (title + primary action) → `Toolbar`
  (search/filter/sort/view toggle) → content → sticky primary action on mobile where
  the header scrolled away.

### 5.4 Forms ([ADR-0009](adr/ADR-0009-forms.md))

Always-visible labels; validate on blur + submit (same zod schema as the server);
inline errors under fields (`aria-invalid` + `aria-describedby`); pending state with
in-button spinner + double-submit guard; error summary focused on server failure;
success toast + announcer; unsaved-changes guard on dirty forms; optimistic updates
only for harmless toggles/reorder.

Saving an existing record: its Save is `SaveButton` (`src/components/ui/save-button.tsx`),
filled (primary) only while something on screen differs from what was saved, and a plain,
unavailable button otherwise. A filled button always means "changes are waiting".

A document that comes in more than one form (Word, PDF, a page to print) shows each as a button on
its row: `documentActions` (`src/components/ui/document-actions.tsx`) in `RowActions`.

Rich text ([ADR-0025](adr/ADR-0025-rich-text-editor-and-sanitiser.md)): the form schema
uses `richTextSchema({ max, required })` (`src/lib/rich-text/schema.ts`), the sheet uses
`<RichTextEditor name=…>` inside a `Field`, and read-only and print views use
`<RichTextView html=…>`. Lists, CSV and search use `htmlToPlainText`. Repositories pass
stored HTML through `sanitizeRichText` before it reaches a sheet, so legacy Access markup
(`<font>`) arrives converted. Never render stored HTML any other way. Prose `Input`/`Textarea`
fields are spell-checked; identifiers (usernames, codes, phone, e-mail) pass
`spellCheck={false}`.

Dates: every date on screen, in print, PDF and export MUST read `YYYY-MM-DD` (the client's
agreed format), through `formatDate` (`src/lib/format.ts`); times read 24-hour `HH:mm`. No
locale date formatter elsewhere (guardrail `src/tests/date-display.test.ts`); month names
used as labels (Gantt month header, financial month columns) are not dates. Date entry boxes
are the native `<input type="date">` and follow the PC's Windows date format.

### 5.5 Detail/edit ([ADR-0010](adr/ADR-0010-detail-edit-pattern.md))

Record open = `Sheet` (bottom sheet < md, right panel ≥ md), URL-synced (`?id=`),
focus returned on close. Full routes only for the decided exceptions (project charter,
meeting workspace, notes editor, financial workflow, Gantt, reports).

### 5.6 Destructive confirmation

One `ConfirmDialog`: names the object ("Delete supplier Acme?"), body states the
consequence in one sentence, danger button = the verb, Cancel focused by default.
Bulk deletes state the count. Soft-deleted data means no "cannot be undone" theatre —
say what happens.

---

## 6. Lists — the DataView standard ([ADR-0006](adr/ADR-0006-dataview.md))

Every list module MUST render through the shared `DataView`:

- Grid (cards) + list arrangements; the choice is persisted per user per module
  (`usp_ViewPreference_Get/Set`, cookie fallback). List view is the default
  (`initialViewOf`) and is an editable datasheet ([ADR-0023](adr/ADR-0023-dataview-datasheet-mode.md)).
- URL-synced state `?q=&sort=&dir=&view=&page=` + module filters, parsed by the shared
  `listParamsSchema`; server-side paging via the list proc contract (§2.3). Filter
  state survives refresh, back and deep links.
- Sticky toolbar; roving-tabindex keyboard navigation (↑↓ move, Enter opens,
  Space selects, Esc clears selection); row selection + bulk-action bar; skeletons via
  `loading.tsx`; `EmptyState` / zero-result (with "clear filters") / `ErrorState`.
- Table columns declare `priority` 1–3; mobile shows priority 1, ≥ sm adds 2,
  ≥ lg adds 3. Cards show the fields listed in the module's issue.
- Result counts announced via LiveAnnouncer; grid↔list switch animated with the View
  Transitions API ([ADR-0007](adr/ADR-0007-animation-policy.md)), CSS fallback,
  disabled under `prefers-reduced-motion`.
- Datasheet: columns come from the factories in
  `src/components/ui/data-view/columns.tsx`. Cells save through `formCellSaver` and the
  module's update action, and each row is gated by `rowAllows("<module>:<verb>")` (the
  row's `ActorAccess` plus per-person overrides). A persistent new-entry row (✓ / ×,
  Enter commits) stays visible with filters on. List-bound columns get the ∨ caret and,
  for Admins, "Edit list…" ([ADR-0022](adr/ADR-0022-managed-lookup-lists.md)).
- Per-user table layout (`ViewPreference.Layout`: column order, widths, row height):
  drag a header to reorder; drag its edge, or focus it and use the arrow keys, to
  resize (a WAI-ARIA splitter that always exposes `aria-valuenow`); drag a row edge for
  row height. The "Table layout" dialog is the keyboard path and has Reset.
- Value colours: a list option may carry a colour (`tones.ts`, `--tone-*` tokens), and a
  list set to "Colour whole rows" tints the row. Views may tint rows themselves
  (`rowTone`, e.g. overdue to-dos).
- Cross-project lists (daily activities, to-dos) show a Project column and a
  `?project=<id>|none` filter.

Modules MUST NOT fork DataView. Missing capability → extend the shared component in
its own MR first.

---

## 7. Feedback & announcements ([ADR-0008](adr/ADR-0008-feedback-and-messages.md))

One `Toaster` (success 4 s / info 4 s / warning 6 s / error sticky; optional Undo; max
3 visible). One `LiveAnnouncer` for route changes, result counts, save confirmations.
Route-transition top progress bar; inline button spinners for actions. PWA
offline/online banner. Error boundaries (`error.tsx`) per route segment with a retry
button; `not-found.tsx` and global error page from the foundation templates. ALL copy
in `src/lib/messages.ts` — short, sentence case, no exclamation marks, no jargon
(guardrail test enforces tone rules).

---

## 8. Accessibility — WCAG 2.2 AA

- Semantic landmarks (`header/nav/main`), one `h1` per page, labels always visible.
- Visible focus (`:focus-visible` ring token) on every interactive element; focus
  trapped in dialogs/sheets (Radix) and returned to the trigger on close.
- Token pairs contrast-verified (≥ 4.5:1 text, ≥ 3:1 UI); axe scan in Playwright per
  module + kitchen sink MUST report zero serious/critical violations.
- Keyboard-complete: every mouse path has a keyboard path (DataView nav, combobox,
  sheet, toasts dismissible).
- `aria-live` used only via the shared Toaster/Announcer (no competing live regions).

---

## 9. Performance budgets

- LCP < 2.5 s on a mid-range phone (4× CPU throttle, Fast 3G) for list pages; INP
  < 200 ms.
- Per-route first-load JS ≤ 170 kB gzip (Next build output is the meter; the build
  fails review if a module exceeds it without justification).
- Streaming: shared route-group `loading.tsx` (`PageSkeleton`) and Suspense around
  slow queries so shells paint immediately.
- Images via `next/image` only; icons are inline SVG (no icon-font/library); fonts:
  self-hosted `next/font/google` (`Plus Jakarta Sans` + `JetBrains Mono`) with system
  fallbacks (loaded once in root `layout.tsx`).
- Caching: Server Component fetch-less reads hit SQL per request (fine for internal
  scale); expensive aggregates (reports, Gantt) may cache with tags + revalidate on
  mutation. No client-side data caches (no SWR/React Query — forbidden list).

---

## 10. Testing ([ADR-0013](adr/ADR-0013-testing-standard.md))

Vitest (node) for schemas/actions/repositories (mock `execProc`), guardrail tests
(no-inline-sql, db-gateway, messages tone); Playwright per module: happy path, one
validation failure, one RBAC denial (post-#4), axe scan; coverage ≥ 80 % lines on
`src/modules/**` + `src/lib/**`; e2e data namespaced `e2e-`; seeds are fixtures.
Never weaken a test to pass CI.

Layout: ONE `tests/` folder per module (`src/modules/<module>/tests/`); shared code in
`src/lib/tests`, `src/lib/auth/tests` and `src/components/ui/tests`; route tests in
`<route>/tests/`; cross-cutting guardrails in `src/tests/` (proc access levels and
`@Permission`, the managed-list registry, datasheet form values). In e2e, a list-view
datasheet holds values in inputs: use `expectListed` / `openListed` / `expectNotListed`
(`e2e/support/datasheet.ts`) and scope form labels to the sheet's form.

---

## 11. Conventions

- **Files**: kebab-case (`supplier-form.tsx`); components PascalCase; hooks
  `use-*.ts`; procs `usp_*`; tables PascalCase singular.
- **Commits**: Conventional Commits (`feat(suppliers): …`, `fix:`, `docs:`, `ci:`,
  `chore:`). Body explains *why*. `[e2e]` / `[lockfile]` flags opt in to those CI
  jobs on feature branches.
- **Branches**: `feature/<module-key>` from `develop`; maintenance `duo/<type>/<desc>`;
  MR → `develop`; release MR `develop` → `main`.
- **PRs**: title
  `Draft: feat(<module>): <summary>`; `Closes #<iid>`; green pipeline required
  (lint, typecheck, test, build, e2e for module MRs — commit with `[e2e]`).
- **Docs**: every structural decision is an ADR in `docs/adr/` before implementation.
  Prose (`*.md`, `docs/`) is exempt from Prettier; code is not.
- **Dependencies** ([ADR-0014](adr/ADR-0014-dependency-policy-and-pins.md)): latest
  stable, minimal set, every runtime addition has an ADR; `package-lock.json` is
  committed; `npm ci` always. The workspace proxy blocks npmjs.org — versions are
  verified via the `lockfile:generate` CI job's report, not locally.

---

## 12. Module Definition of Done

Copy-paste checklist — also embedded in each module issue:

```
- [ ] ADR added/updated for any new structural decision
- [ ] Migration(s) NNN_*.sql: tables per source analysis + audit cols + RowVer + soft delete
- [ ] Procs: usp_<Entity>_{Create,GetById,List,Update,Delete} (+ business verbs),
      CREATE OR ALTER, audit rows in-transaction, THROW error contract,
      List proc follows ADR-0016 exactly
- [ ] Seeds from docs/source/analysis/access-database.md §4, idempotent
- [ ] Repository: execProc only, zod row parsing, typed inputs
- [ ] Schemas: zod input schemas shared client/server
- [ ] Actions: action() wrapper with permission + revalidate; no raw server actions
- [ ] List page: DataView (grid + list), URL state, server paging, empty/zero/error
      states, view preference persisted; card fields + column priorities per issue
- [ ] Detail/edit per issue pattern (Sheet or decided full route); ConfirmDialog for
      destructive ops; unsaved-changes guard
- [ ] Copy added to src/lib/messages.ts only; no hints/tooltips/helper text (except §5.1's exceptions)
- [ ] A11y: labels, focus management, axe scan clean (serious/critical = 0)
- [ ] Tests: Vitest (schemas, repository w/ mocked db, action success+failure),
      Playwright (happy path, validation failure, RBAC denial, axe), coverage ≥ 80 %
- [ ] npm run lint && typecheck && test && build green in CI; e2e green ([e2e] commit)
- [ ] No new dependency without ADR; lockfile updated via [lockfile] job if needed
- [ ] MR from feature/<module> → develop, template filled, Closes #<iid>, pipeline green
- [ ] Issue acceptance criteria all checked; TRACEABILITY.md row updated
```
