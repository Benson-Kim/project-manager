# ADR-0083 — One person record: `app.Person` is the directory

Status: Accepted · 2026-12-10 (proposed 2026-12-04) · Session: people model
Builds on ADR-0021 (per-project access levels), ADR-0002 (stored-procedure-only data access),
ADR-0012 (the proc error contract) and ADR-0082 (migrations are a deploy step).
**ADR-0021 is not amended and not superseded.**

## Context

The product has no single idea of a person. Four separate things describe people, and nothing
links any of them to any other.

| Where | What it holds | What it cannot do |
|---|---|---|
| `auth.[User]` (`004_auth_schema.sql`) | Username, PasswordHash, DisplayName, Email, RoleId, SessionVersion | Knows nothing about project work |
| `app.ProjectAssignee` (`010_project_assignee.sql`, `AccessLevel` added in `017`) | `UserId` + `AccessLevel` — the row every access check reads (ADR-0021) | Carries `PersonName NVARCHAR(255) NOT NULL`, a duplicate of `User.DisplayName`; `UserId` is nullable and a row without it grants nothing |
| `app.Stakeholder` (`003_domain_schema.sql:102`) | The project register of people, and the FK target work is assigned to | `ProjectId NOT NULL` and **no `UserId`**. The same human on three projects is three unrelated rows that the database has no way to know are one person |
| Six free-text columns | A typed-in name | Not joinable, not countable, not reassignable |

The six free-text columns, verified in the schema:

| Column | Declared in |
|---|---|
| `Project.ProjectManager` | `003_domain_schema.sql:36` |
| `QuestionAnswer.AssignedTo` | `003_domain_schema.sql:374`, and again in `009_question_answer.sql:28` |
| `RiskIssue.Owner` | `003_domain_schema.sql:428` |
| `DailyActivity.AssignedTo` | `003_domain_schema.sql:632` |
| `ParkingLotItem.Owner` | `015_parking_lot_item_fields.sql:19` |
| `TodoItem.Assignee` | `047_todo_item_assignee.sql:20` |

`ParkingLotItem` is the clearest illustration: it carries `Owner` as free text **and**
`FK_ParkingLotItem_Stakeholder_StakeholderId` on the same row, with no constraint between them.
Nothing in the schema says which of the two is the owner.

Three things follow from this, and the first is not a design smell but a live bug in shipped code.

1. **The only bridge between a user and a stakeholder is a string match on email address.**
   `usp_Mention_ListForMe` says so in its own header: a stakeholder row is taken to be the same
   person as a user when their email addresses match, because that is the only link the schema
   carries. The consequences are all live today. A stakeholder with no email address, or a
   different one, is invisible to the person who *is* them. Two people behind one shared mailbox
   (`info@`, `pm@`) resolve to each other and read each other's mentions. Changing an email
   address silently re-points history. And the match is `NULLIF(TRIM(...))` equality inside a join
   predicate — unindexed, and not something the query optimiser can do anything useful with.

2. **The assignment spine is half-built.** Eleven tables already carry a foreign key to
   `app.Stakeholder`: `KeyDeliverable`, `KeyDeliverableAssignee`, `MeetingParticipant`,
   `MeetingActionItem`, `ParkingLotItem`, `Requirement` (`OwnerStakeholderId`), `Decision`
   (`OwnerStakeholderId`), `DecisionStakeholder`, `ResponsibilityMember`, `ChecklistItem` and
   `Mention` — several through the composite `(StakeholderId, ProjectId)` key that makes a
   cross-project pointer impossible. The structure is already there. It simply stops at the six
   registers above, and the thing it points at is per-project rather than a person.

3. **Offboarding is unguarded, not merely unsafe.** `usp_Stakeholder_Delete` soft-deletes with a
   rowversion predicate and writes an audit row, and performs **no check of the eleven
   referencing tables**. Deleting a stakeholder leaves live `KeyDeliverableAssignee`,
   `MeetingActionItem`, `ChecklistItem` and `ResponsibilityMember` rows pointing at a deleted
   person. On the other side, `usp_User_Deactivate` sets `IsActive = 0` and bumps
   `SessionVersion`; it touches no assignment and no `ProjectAssignee` row. There is no single
   place that can answer "what is this person still holding?", because there is no person.

The house already knows the right shape for part of this.
`046_meeting_action_assignee_other.sql` solved the free-text problem once, for meeting actions:
`AssignedToStakeholderId` FK, plus `AssigneeOther NVARCHAR(255)` for someone outside the project,
plus `CK_MeetingActionItem_OneAssignee` enforcing at most one of the two at table level. Its own
header names `QuestionAnswer.AssignedTo` as the same shape left undone.

## Decision

**One person record.** `app.Person` becomes the directory: one row per human being known to this
deployment, tenant-wide, independent of whether that human can sign in.

1. **`app.Person` is the directory.** DisplayName, Email, IsActive, with the standard soft-delete,
   rowversion and audit columns (ADR-0011). A partial unique index on Email where it is non-null
   and not deleted. It is the only thing in the system that means "a person".

2. **`auth.[User]` keeps credentials and the global role, unchanged.** The link is
   `app.Person.UserId INT NULL` referencing `auth.[User]`, under a filtered unique index: at most
   one person per account, and **a person may have no account at all**. A contractor, a sponsor,
   a supplier's engineer, anyone who is named in the work and never signs in — that is a
   first-class Person, not a degenerate case to be worked around. The direction is chosen so the
   `auth` schema is not touched; `app.ViewPreference.UserId → auth.[User]` is the existing
   precedent for pointing from `app` into `auth`.

3. **`app.ProjectAssignee` keeps per-project access, and ADR-0021 stands exactly as written.**
   Access is still `ProjectAssignee.UserId` plus `AccessLevel`, still resolved by
   `ufn_AccessLevel_Resolve` / `usp_Project_AssertAccess`, still Viewer 1 < Contributor 2 <
   Manager 3, and the `Role` column is still a display title that grants nothing. The row gains a
   nullable `PersonId` so the assignment can be reported against the directory, and that is the
   whole of the change. **Nothing in this ADR moves authorization into `app.Person`**, and no
   access decision may ever be taken from a Person row. The obvious misreading of this document
   is that the directory becomes the authorization model; it does not, and a change that makes it
   so needs its own ADR superseding ADR-0021.

4. **`app.Stakeholder` becomes a per-project membership of a Person.** It keeps its project
   attributes — project role, engagement level, communication preference, the rest — and gains
   `PersonId`. The invariant "one live stakeholder per (ProjectId, PersonId)" is a partial unique
   index in the database, not an assumption inside a proc. The eleven existing foreign keys are
   untouched: work still points at the project membership, and the membership now points at the
   person, so "everything this human holds, across every project" becomes one join instead of a
   guess.

5. **`app.Assignment` is a derived index, maintained inside the writer's transaction.** One live
   row per person per assigned record: PersonId, ProjectId, EntityName, EntityId, DueDate,
   Status, EffortHours, with soft-delete and audit columns and a unique index on
   `(EntityName, EntityId, PersonId) WHERE IsDeleted = 0`. It is written by `usp_Assignment_Set`,
   called from each module's create, update and delete procs **in the same transaction as the
   record itself**, so the business row and its index commit together or not at all.

   This is not a new mechanism. It is the shape `usp_Mention_Set` already follows for
   `app.Mention` (migration `106`): the caller passes the full wanted set, the proc makes the rows
   match that set and nothing else, drops entries that are no longer valid rather than failing the
   save, writes one audit row holding the before and after lists, and does all of it inside
   `BEGIN TRAN … COMMIT` with `XACT_ABORT ON`. The argument for the pattern is stronger for being
   already proven in this codebase against a shipped feature.

6. **The email-matching bridge is removed, not kept beside the new link.**
   `usp_Mention_ListForMe` is rewritten to join `Person.UserId = @ActorUserId`. The shared-mailbox
   collision and the no-email blind spot go away at that point, and they are the reason the first
   migrations are worth applying even if nothing else in the people model ever follows.

7. **The six free-text columns are converted one register at a time, using the `046` pattern
   verbatim**: a nullable `…PersonId` foreign key, composite with `ProjectId` where the table is
   project-scoped; the existing text column retained as the "someone outside the project"
   fallback; and a **table-level** `CHECK` that at most one of the two is set. Table-level matters
   — a column CHECK naming a second column raises error 8141 on apply, which is why `046` is
   written the way it is and why `src/tests/migration-check-constraints.test.ts` exists.

8. **Everything above is schema, and schema is applied by the deploy step (ADR-0082)**, never at
   start-up. Every migration is numbered and idempotent, and every read and write of the new
   tables goes through stored procedures (ADR-0002) that fail with the contract codes of ADR-0012
   — `50001 NOT_FOUND`, `50002 CONFLICT`, `50003 FORBIDDEN_ROW`, `50004 VALIDATION`,
   `50005 DUPLICATE` — and never with an ad-hoc message.

## The alternative that was rejected: union over the registers

The cheap option is to leave all four models where they are and compute a person's identity on
read: `UNION ALL` across the registers, group by email address where there is one and by name
where there is not, and present the result as though it were a person. It needs no migration and
no backfill.

It deserves a fair statement, because it buys real things. It ships in one pull request with no
schema change at all, so there is nothing to apply to a client database and nothing that can
half-apply on a PC that is switched off mid-update. It cannot corrupt existing data, because it
only reads. It gives a cross-project "my work" list quickly enough to demonstrate to the client.
And it is trivially reversible: delete the view, and the product is exactly where it was. Against
the chosen option's two migrations and an imperfect backfill, that is not a weak case, and anyone
reading this in a year with a deadline in front of them will find it attractive. These are the
reasons it was still rejected.

1. **It keeps the bug instead of removing it.** Matching on email at read time *is* the hack in
   `usp_Mention_ListForMe`, promoted from one proc to the whole product. Shared mailboxes still
   collide; changing an email address still silently re-points history; a stakeholder with no
   email is still invisible to themselves. Rewriting the feature in order to preserve its defect
   is the worst available trade.

2. **It cannot represent a person who has no email address.** `Stakeholder.EmailAddress` is
   nullable and real client data uses that. Under a union, such a person has no identity at all —
   not a weak one, none — so they can hold no work and appear in no list. That is a large fraction
   of exactly the people the client wants to track: site staff, subcontractors, the supplier's
   representative.

3. **There is no identity to hang anything off.** Capacity is hours per person over time, and
   offboarding is "reassign everything this person holds, then sign them out". Both need a
   durable key that survives a name being spelled differently on another project. A computed
   grouping is not a key: it cannot be a foreign key target, it cannot be audited, and it changes
   under you when somebody corrects a typo. `usp_Person_Offboard` cannot be written against it at
   all, which means the hole in `usp_Stakeholder_Delete` stays open permanently.

4. **Every read pays the union cost, forever, and the cost lands where it hurts most.** The
   cross-project assignment list and the workload aggregation are precisely the two queries this
   work exists to make possible, and they are the two a union handles worst. A `UNION ALL` over
   ten registers cannot be indexed and cannot be keyset-paged, so the inbox either returns
   everything or pages in the application; resolving per-project access row by row across ten
   tables is linear in the whole database rather than in the page being shown; and a weekly
   workload bucket means re-deriving every person's identity across every register on every
   refresh. The standards are explicit that lists page in the database and that reports aggregate
   in SQL or from a maintained read model. A maintained index is written once per save, by the
   transaction that already holds the row. A union is computed on every read by everybody, forever.

5. **It does not actually avoid the hard part.** The reconciliation that makes a union usable —
   deciding that "J. Wanjiku" on one project and "Jane Wanjiku" on another are one human — still
   has to happen. The union does it silently, on every read, with no record of what it decided and
   no way for a human to correct it. The chosen option does it once, in a backfill, writes down
   what matched, and gives a person a screen on which to fix the rest.

The honest summary is that the union is cheaper to build and more expensive to own, and that it
forecloses the two features — capacity and safe offboarding — that motivated the work.

## Consequences

The costs come first, because they are real and they land on client machines.

- **Two migrations against live client databases.** They are additive and idempotent, applied by
  the deploy step (ADR-0082) with its pre-upgrade backup, and the first of them changes no
  behaviour at all. That makes them about as safe as a schema change gets, but a schema change on
  a PC in the field is never free.
- **The backfill will be imperfect and needs a human.** It matches on `User.Email` =
  `Stakeholder.EmailAddress`, then on exact first and last name within a project, then gives up
  and leaves `PersonId` NULL rather than guessing. Real data will produce duplicates — the same
  human entered under two spellings on two projects — and there is no automatic fix for that. The
  backfill therefore **reports what it matched and what it did not**, and a merge-two-people
  screen is part of the work rather than a later nicety. A backfill that guesses quietly would be
  worse than one that leaves gaps.
- **Both the old columns and the new link exist for a while.** Each register keeps its text column
  as the outside-the-project fallback, so for the converted tables the duplication is permanent by
  design and governed by the one-of CHECK; for the unconverted ones it is temporary and visible.
  During that period a reader must know which column to trust, and the CHECK constraint is what
  makes that answerable rather than a convention.
- **Every module's write procs gain a call.** `usp_Assignment_Set` has to be called from each
  create, update and delete that can change who owns a record. Miss one and the index silently
  drifts from the records it indexes — the same exposure `app.Mention` already carries, with the
  same answer: a test asserting exactly one index row per person per record, that a delete removes
  it, and that a failed write leaves none behind.

What it buys:

- The email-matching hack is gone, and with it a correctness bug in a shipped feature.
- A person with no account, and a person with no email address, are ordinary rows rather than
  cases the product cannot express.
- "Everything this human holds, across every project" becomes one indexed, keyset-paged query, so
  the cross-module work list and the workload view are affordable rather than theoretically
  possible.
- Offboarding becomes writable: one transaction that reassigns open work, soft-deletes the access
  rows, deactivates the account and bumps `SessionVersion`, with one audit row and a confirmation
  that names the consequence instead of asking "are you sure?".
- `usp_Stakeholder_Delete` can finally be given the reference check it has never had, because
  there is now something to check against.

What is deliberately left out:

- No metrics are named for the new procs. Query duration and row counts belong with the read model
  when it lands, not with the directory.
- Nothing here is cross-tenant. Modulus is single-tenant per deployment, so "tenant-wide" means
  "this database".
