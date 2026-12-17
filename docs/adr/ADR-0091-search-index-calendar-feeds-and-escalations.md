# ADR-0091 — Search index, calendar feeds and escalations

Status: Proposed · 2026-12-10 · Session: PMO product design
Builds on ADR-0021 (per-project access levels), ADR-0024 (per-person overrides), ADR-0026
(attachments and their quota), ADR-0083 (one person record) and ADR-0090 (absence privacy).

## Context

Global search found keywords, stakeholders and suppliers only. Every other record (projects, work
items, requirements, risks, decisions, meetings, notes and their pages, boards and cards, to-dos,
daily activities, assumptions, objectives, checklists) could only be found inside its own register.
Searching each table live in one query would repeat fifteen sets of joins, rich-text handling and
access rules in two procedures, and would scan rich text on every keystroke.

People also asked to see a project's dates in one calendar, to subscribe to it from their own
calendar app, to be told when something slips, and to attach files to more than daily activities,
notes and financial documents. Each of these reaches outside the screen that owns the record, so
each is a new way to leak a record to someone who may not open it.

## Decision

1. **One search index row per live record** (`app.SearchDocument`, migration 135). It holds a
   plain-text title (at most 300 characters) and snippet (at most 1000), the project, the creator
   and the record's visibility. `dbo.ufn_SearchDocument_Source` is the one place that says what each
   of the fifteen kinds shows; rich text never reaches the index (a risk's description is stripped
   of its tags by `dbo.ufn_SearchDocument_Text`). The index answers *what matches*, never *who may
   see it*.

2. **The index commits with its record.** Every create, update, delete and restore writer of the
   fifteen kinds calls `internal.usp_SearchDocument_Sync` (one record; a note brings its pages and a
   board its cards) or `internal.usp_SearchDocument_SyncProject` (a cascade, a restore) inside its
   own transaction. Both refuse to run outside one. Writers that change nothing the index holds are
   listed, with their reason, in `src/tests/search-calendar-escalation-sql-guardrails.test.ts`, which fails when a
   new writer is neither wired nor listed. A deleted project's rows are removed with it. Seed
   `035_search_document.sql` catches the index up after the procedures are applied (migrations run
   before functions exist), the same way seed 034 catches the assignment index up.

3. **Access is decided when reading, by one rule.** `dbo.ufn_SearchDocument_CanSee` applies the
   project level (`ufn_AccessLevel_Resolve`), the section's read permission
   (`ufn_Permission_CanRead`), visibility (`ufn_Visibility_CanSee`) and the to-do rule (owner or
   Manager); a record with no project is found by its creator only. `usp_Search_Global` and
   `usp_Search_Browse` keep their signatures and columns, read the fifteen kinds from the index with
   the same escaped match on title and snippet, and cap each kind at `@TopPerKind`.

4. **One project calendar.** `usp_ProjectCalendar_List` lists to-dos, deliverables, milestones,
   meetings and their actions, sprints, cards, risks, supplier contracts, statutory holidays and
   absences in one shape. Each kind needs its section's read permission and the reader's
   visibility; absence comes from the team capacity rule (ADR-0090), so it is a name and a date only.

5. **Calendar feeds by hashed link.** A subscription link carries a random secret; only its SHA-256
   hash is stored (`app.ProjectCalendarFeedToken`). The link resolves only while it is not revoked, its user
   is active and still reads the project, checked again on every fetch. A link is its maker's to list
   and revoke, at most ten live per person. A feed meant to leave the team is read with
   `@SharedOnly = 1`, which drops every Internal item and every absence.

6. **Escalations are raised by a system run.** A project Manager turns each of seven kinds on and
   sets its threshold (`app.EscalationRule`); a kind never set is off. `usp_Escalation_Evaluate` is
   set-based and idempotent: one alert per rule, record, dedupe key (the due date, or the budget
   threshold) and recipient, enforced by a unique key. Recipients are the project's Managers and the
   item's assigned people with an account, each re-checked for access, section permission and
   visibility. The budget kind reads `ufn_Project_HealthMetrics`, never a second formula. There is
   no tolerance kind: no tolerance setting exists outside the method-specific tables.

7. **Attachments on eight more records** (migration 137): project, work item, requirement, supplier,
   meeting, decision, risk and card, each with a link table shaped like `app.DailyActivityFile` and
   the same six procedures, under the same quota contract (owner row lock, then the bucket lock,
   then `QUOTA_EXCEEDED`). A board moving project takes its card files and the destination's quota
   with it; a deleted project takes these files with it; restoring a file checks its owner is live
   and re-checks the quota.

## Consequences

- Search for the fifteen kinds is one indexed scan, and a record and its index row cannot drift:
  they commit together or not at all.
- Saves of the indexed kinds do slightly more work; cascades resync one project.
- Access rules stay in the functions every other read uses, so a change there reaches search,
  calendar and alerts at once.
- A calendar app polling a feed stamps the link's last use, at most every five minutes, without an
  audit row.
- A link's times mean the zone of the person who made it, and it is answered the same way as a person's
  own link (ADR-0086, section 5).
- Deleting a record does not delete its new-style attachments; they stay counted and come back when
  the record is restored.

## Amendment 2026-12-17: project calendar links on the desktop edition

Asked for by the USER after 1.0.36, which had stopped offering them there. The links 1.0.35 made could
never be read: the app's server takes a new port at each start and refuses every request without the
per-launch token (ADR-0032).

- The Electron main process listens on `127.0.0.1:47614` while the app runs, also in the tray. The
  port is fixed, so a link keeps working after a restart.
- It passes on a `GET` or `HEAD` of `/api/calendar-feed/<43-character secret>` and nothing else: no
  query, cookie or other header of the caller's, and only under the host name `127.0.0.1:47614`, so a
  web page cannot reach it through a name of its own. The link's secret is still checked by the app's
  server on every read, and revoking works as before.
- Only calendar apps on the same PC can read such a link. Phones and online calendars cannot, and the
  panel says so; two-way calendar sync (ADR-0086) is the way to reach those.
- When another program, or Modulus opened by a second Windows user, holds the port, the app offers no
  link for that run and says so. It does not move to another port, which would break links in use.
