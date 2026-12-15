# ADR-0090 — Team capacity and absence privacy

Status: Accepted · 2026-12-10 · Session: people model
Builds on ADR-0083 (one person record), ADR-0021 (per-project access levels) and ADR-0012 (the proc
error contract).

## Context

Until now a vacation day or a day off belonged to an account (`NonWorkingDay.UserId`) and was read
by that account alone. Planning needs more than that: a project manager has to see that a team
member is away next Tuesday, record leave for someone who never signs in, and see how much of a
person's week is already promised elsewhere. Each of those reads crosses a line the old rule held:
one person's calendar shown to another, and one project's work shown to someone who cannot open
that project.

What a person does on their day away, and why, is theirs. Whether someone is free is the team's
business. The design has to give the team the second without leaking the first.

## Decision

1. **A day away belongs to a person.** `NonWorkingDay.PersonId` names the directory person (R1,
   migration 134). A statutory holiday names nobody and is app-wide. Several people away on one date is ordinary, and since migration 148 one person may have
   several entries on one date; the team capacity read still lists that person once a day.

2. **Who may mark or clear it**: the person themself, an Admin, or a Manager of a live project the
   person belongs to (`internal.usp_NonWorkingDay_AssertOwner`). The Manager level comes from
   `ufn_AccessLevel_Resolve` exactly as every access level does; the directory only says which
   projects to ask about (ADR-0083 Decision 3). Anyone else gets `50003`.

3. **What others see**: `usp_NonWorkingDay_ListTeamCapacity` returns PersonId, DisplayName, Date
   and Kind, and Kind is only `Holiday` or `Unavailable`. Vacation versus day off, the note and the
   icon never leave `usp_NonWorkingDay_List`, which returns the actor's own rows only. The team is
   the people who share a project the actor can open, or the members of the project asked for
   (Viewer on it). A guardrail pins that the team read selects no Note, Icon or DayKind.

4. **The work calendar is unchanged**: `ufn_WorkCalendar_*` and the Gantt read only
   `DayKind = 'holiday'`. A person's leave lowers their capacity; it never moves a deliverable's
   dates. A guardrail pins this.

5. **Capacity and demand**: `usp_Resource_WorkloadHeatmap` gives each person's week —
   `DefaultWeeklyHours` spread over the workweek's days, less holidays and their days away, against
   the effort of their open assignments due that week and the hours logged on activities assigned
   to them. Bands: under 70 %, ok 70-95 %, full 95-105 %, over 105 %, conflict when there is demand
   and no capacity.

6. **Other commitments**: demand on a project the viewer cannot open is summed into one row whose
   ProjectId and ProjectName are NULL. The hours count, so a person already full elsewhere shows
   as full, but the project is never named and no row from it is returned. An external member sees
   only themself.

## Consequences

- A manager can plan around leave without learning its reason, and can record leave for a
  contractor who has no account.
- An administrator may now clear anyone's day; before, nobody but the owner could. The audit row
  names who did it.
- The "other commitments" total can reveal that unnamed work exists. That is the point: hiding
  it would show the person as free when they are not.
- Demand is placed in the week the work is due, not spread over its span; a long piece of work
  shows as one peak. Spreading it is a later refinement and needs no schema change.
