# db/tests

Behaviour checks that run the stored procedures against a seeded database (the CI `db-apply`
job, after the seeds, with `E2E_SEED=1`). CI connects them as the app's EXECUTE-only login
(`pm_web`, ADR-0033), so they also prove each proc works without any table right; they call
procs only and need nothing more. They complement the static guardrails in `src/tests`:
those pin what the proc text says; these prove what the procs do (access across projects and
owners, quotas, concurrency, money rules). Each script exits non-zero on the first failing group
and prints `N passed, M failed`.

- `financials-procs.cjs` — ADR-0029/0031: financial templates, financials, lines, transactions,
  tax profiles.
- `financial-documents-procs.cjs` — ADR-0030: template documents and their validation, the
  snapshot copy, roles and overrides, access across projects, duplicate names, caps, moves, copy
  from a template, attachments (quota, cross-owner ids both ways), cascades, dropped legacy procs.
- `financial-documents-race.cjs` — ADR-0030 under concurrency: the document cap, unique names
  (creates, copies, renames), the file quota, and delete versus attach.
- `requirements-procs.cjs` — ADR-0037: roles and overrides, object-level access across projects,
  the trace and allocation rules (need vs solution, same project, no self-link), per-project
  reference numbers never reused, the shared met tick across deliverables, a deliverable delete
  that keeps the requirements, a requirement delete that removes its links and allocations, a
  create whose links fail after the insert leaving nothing behind, and (ADR-0048) sub-requirements
  50 levels deep, a parent's delete refused unless asked to move its children up a level, and that
  move's numbering, audit and stale-version refusal.
- `key-deliverable-assignees.cjs` — migration 015: none, one and many assignees on a deliverable,
  clearing the set, a repeated id landing once, and a stakeholder of another project being dropped
  rather than refused.
- `key-deliverable-milestone.cjs` — migration 043 / ADR-0046: a milestone is one day and has no
  sub-items. Creating one as a date, refusing one asked for with a span, converting either way,
  dragging but not stretching it, an update deriving its end from its start, no item under a
  milestone (create and move) and no parent becoming one, a stale RowVer conflicting, and its one
  day rolling up into its parents.
- `key-deliverable-dependency.cjs` — migration 044 / ADR-0046 decisions 5-10: the rules no
  constraint can express and the scheduler itself. A self-link, a duplicate ordered pair, a cycle,
  an ancestor pair and a cross-project pair all refused; each of the four types at its boundary
  (including FS and SS at lag 0, where they differ by one day); a lag pushing further; a push
  carried down a chain and re-run when the head is dragged; a predecessor moved earlier leaving its
  successors put (push-only, decision 7); a successor dragged too early put back; a summary
  successor moved as a branch and rolled up; a pushed milestone keeping its one day; an undated end
  scheduling nothing; a link read back on its successor row with its RowVer; retyping, a stale
  RowVer conflicting, an idempotent no-op relink, unlinking and re-linking the same pair; a deleted
  item taking the links at both of its ends; and a link alone moving the Gantt freshness stamp.
- `bpmn-diagram-procs.cjs` — ADR-0064: diagram create, list, open, rename, save and delete; the level
  each needs and a member of another project refused by id; a stale RowVer, non-JSON, a wrong document
  version and a drawing over 300,000 characters refused; saves audited by element count; two saves on
  one version, one of which lands.
- `whiteboard-procs.cjs` — migration 086: whiteboard create, list, open, rename, save and delete; the
  level each needs and a member of another project refused by id; a stale RowVer, non-JSON, a wrong scene
  version, elements that are not a list and a scene over 800,000 characters refused; saves audited by
  element count; names and scene text shaped like SQL stored as typed; two saves on one version, one lands.
- `checklist-procs.cjs` — ADR-0066: checklists, added columns of every kind, rows, the done tick,
  cells (a bad date, a `javascript:` link, a typed to-do refused), sign-off and the to-do button (one
  live to-do per cell); the level each needs; a stale RowVer; the 30-column cap; a column of another
  checklist refused; a deleted column's values gone; audit rows; two writes on one row, one of which lands.
- `register-columns-procs.cjs` — ADR-0067: a built-in column's project name (a label row only, the
  data untouched, cleared back to the default), names unique ignoring case across built-in and added
  columns, a stale RowVer on labels, columns and cells, the 5-column cap, values kept under a renamed
  column, choices renamed by id with the filter following and kept while in use, a kind change refused
  while values exist, a soft delete that keeps values, the level each needs, audits, two renames at once.
- `requirement-canvas-procs.cjs` — ADR-0061: canvas details, reveal, move and hide of nodes, the
  whole-project Items and Links reads, and the one-at-a-time WBS link, including parallel writes.
- `stakeholder-matrix-procs.cjs` — migration 066: power, interest and stance through create, update,
  get and list (0 and 100 kept, 101, -1 and an unknown or wrongly cased stance refused); the place
  proc moving only power and interest, refusing a stale RowVer, a Viewer and a Contributor, and
  writing one audit row; the whole-project matrix read and its access; and places being per project.
- `responsibility-matrix-procs.cjs` — migration 071 and ADR-0062: matrices per framework and row
  kind, members (at most 40, ordered, moved, removed), cells on WBS and decision rows, roles from
  another framework or project refused, one-per-row roles as CONFLICT unless moved (including from
  a non-member WBS assignee), outsiders and other projects' matrices refused, parallel adds, and a
  cell write bumping the WBS item's RowVer.
- `requirements-race.cjs` — ADR-0037 under concurrency: parallel creates get distinct numbers,
  a link racing a delete leaves no link to a deleted row, a type change racing a new link stays
  valid, and parallel moves under one deliverable leave the order 1..n.
- `notes-procs.cjs` — ADR-0035 and its 2026-10-23 amendment: the project-less shared space
  (every user reads, creates and edits notebooks and pages; only an Admin deletes), project
  notebooks that keep their project's levels, and the cross-project list (the actor's projects
  plus the shared space, the No project filter, each row's project name); and ADR-0053's tabs
  (the first tab takes every page, a tab keeps its last page, a tabbed notebook keeps its last
  tab, a moved page lands at the end of its new tab, and "Remove tabs" keeps the shown order).
- `notes-race.cjs` — the shared space under concurrency, where any user may write: parallel saves
  of one page (one winner, no lost update), parallel page adds (distinct places), an add or a
  save racing the notebook's delete (the page goes with it), a reorder racing an add, a save
  racing the page's delete, two Admins deleting the same row, a rename or reorder racing the
  notebook's delete, parallel adds at the 500-page cap and delete-plus-add churn there, and a
  mixed load of six users.
- `boards-procs.cjs` — ADR-0038: the board as its own access scope, the standalone shared space
  (everyone a contributor, the creator its manager), per-person overrides on a project board and
  never on a standalone one, rowversion concurrency, the starting-columns payload validation,
  LIKE-metacharacter search, and a board whose project was deleted. Then the cards: a column or
  neighbour from another board refused, the assignee rule, the work-in-progress limit, an edit
  that can move nothing, the five-set board read and its counts, the assignee picker, and a
  column delete that reflows its cards and never takes a board's last column. Then the phases
  and sprints: a phase released of its sprints rather than deleted with them, a sprint created
  planned, the second start refused while one is running, a completion that moves the unfinished
  cards and keeps the done ones, and a completed sprint that can be neither edited nor deleted.
- `boards-race.cjs` — ADR-0038 under concurrency: 20 creates into a column of limit 5 leave
  exactly 5, 20 moves into the last free slot leave exactly 1 winner, a forced renumber never
  surfaces as INTERNAL and never leaves two cards sharing a rank, an edit racing a move of one
  card gives one winner and one CONFLICT, and no live card is left in a deleted column or on a
  deleted board. Then the sprint lifecycle: one sprint starts out of ten parallel attempts (never
  as error 2601), one completion moves the unfinished cards once, no unfinished card is stranded
  in a completed sprint, and no live card or sprint is left pointing at a deleted sprint or
  phase. The packaging and board-relink races wait for those procs (slices B4-B5); the file
  lists them so the gap is visible.

- `risk-issue-procs.cjs` — #14 / ADR-0050: the project access the five risks & issues procs gained,
  which is the module's whole substance (they checked none since module #3). The level each write
  needs and the Viewer that may only read, object-level access across projects for read, update,
  delete and the project list, the Admin bypass, `@ProjectId` ignored on update so a forged payload
  cannot move a record between projects, the five managed lists refusing a value outside them, the
  date order rule on create and update, a stale RowVer conflicting on both writes, the
  cross-project list filtered to the actor's projects with their level on each row, a LIKE
  metacharacter searched for literally, and a delete that leaves every read. The Update carve-out
  for a migrated inverted date pair is not covered: only migration makes one, and the EXECUTE-only
  login cannot forge one.

- `alert-subscription-procs.cjs` — who may retire whose browser push endpoint. A subscription is
  an object with an owner, but neither retire proc checked the owner: both were safe only because
  every caller passed a server-derived id. Covers the checks that close it — only the owner or the
  dispatch service retires one endpoint, only the user themselves or an Admin retires a user's
  endpoints, an unknown or already-retired id stays a silent no-op for the dispatch loop, and one
  endpoint belongs to one user at a time so a shared browser profile transfers rather than shares.

- `users-procs.cjs` — Settings > Users: every user proc refuses a non-Admin, a NULL actor and a
  deactivated Admin; an unknown id tells a non-Admin nothing; a User reads only their own account
  and sets only their own password; an Admin never demotes or deactivates themselves; deactivate
  and a role change end live sessions; a stale RowVer conflicts; and two Admins demoting each
  other at once leave exactly one change.

- `audit-procs.cjs` — Settings > Audit log: both audit procs refuse a User, a NULL actor and a
  deactivated Admin, and an unknown id tells them nothing; an Admin's list is paged with its
  TotalCount, newest first (oldest on request), carries no JSON and searches `%` and `_`
  literally; an entry returns what it recorded without a password hash; an unknown id is NOT_FOUND.
- `todo-recurrence-procs.cjs` — recurring to-dos: a rule is refused field by field per unit, and
  without a start date; rule writes check and move the to-do's RowVer, occurrence writes check
  their own and leave the series' alone; clearing an occurrence's changes deletes its row; a
  pattern change deletes only future rows (into the audit), an ending change keeps them; the rule
  reads back to the to-do's readers only; a series keeps its start date, and moving it deletes only
  future rows; the calendar refuses 63 days, shows moved occurrences, and hides another user's to-do.
- `non-working-day-procs.cjs` — vacation days, days off and statutory holidays: the two scopes
  cannot be mixed (a holiday needs a project, a personal day refuses one); a personal day is read
  and removed only by its owner; a project holiday needs the project's Manager to add or remove and
  is hidden from the "no project" filter; a day already marked is left as it is; and the input the
  procs refuse — a date that is not a day, none, more than a window holds, an unknown mark, markup
  in the note, and a window wider than the calendar reads.

Run one locally against the test database: `DB_NAME=ProjectManager_t1028 node db/tests/financials-procs.cjs`.
`.env` fills the other `DB_*` values but names the real database, so `support/test-env.cjs` refuses
to start when `DB_NAME` is unset, or is `ProjectManager` outside CI.
Never run them against a database anyone depends on: they create projects and leave
soft-deleted rows behind.
