# ADR-0092 — Templates, flow metrics, edit presence and print layouts

Status: Proposed · 2026-12-11 · Session: PMO product design
Builds on ADR-0021 (per-project access levels), ADR-0022 (managed lookup lists), ADR-0024
(per-person overrides), ADR-0028 (meetings), ADR-0038 (boards), ADR-0052 (deliverable cards) and
ADR-0091 (search index).

## Context

A new project started from a blank charter, even when the team ran the same kind of project every
quarter. Boards recorded where a card was but not when it got there, so lead time, cycle time and
burndown could not be read back, and moving a deliverable's card to "Done" left the deliverable's
own status behind. Two people could open the same whiteboard, diagram, note page or meeting and
overwrite each other without knowing the other was there. Minutes printed in one fixed layout.

## Decision

1. **A template is a project with a flag** (`app.Project.IsTemplate`, migration 138). Only the
   project's Manager sets it (`usp_Project_SetTemplate`); every reader sees it. There is no second
   copy of the project's shape to keep in step.

2. **A clone goes through the create path.** `usp_Project_Clone` makes the new project under the
   same create limit (`internal.usp_Project_AssertCreateRoom`) and makes the actor its Manager
   (`internal.usp_Project_AddCreator`); `usp_Project_Create` now calls the same two. The actor needs
   Viewer on the source and read on every part asked for (objectives, deliverables, requirements,
   financials, boards, checklists, register columns, risks); a part they cannot read is refused, an
   unknown part is refused. Only records the actor can see are copied. The charter is always copied.
   Every date moves by the gap between the source's start and the new start. Never copied: people
   and assignees, statuses, actuals, progress, done marks, owners, sprints, card history, cell
   values, files, baselines, financial amounts, codes and numbers; risks restart open. The clone
   writes one audit row naming its source, and brings the search and assignment indexes in line
   inside its own transaction.

3. **A card move is recorded** (migration 139). `usp_BoardCard_Move` writes one
   `app.BoardCardTransition` row per move to another column, stamps `StartedAtUtc` when a card first
   leaves the first column, sets `CompletedAtUtc` on entering the last column and clears it on
   leaving. `usp_Board_GetMetrics` reads lead and cycle time (50th and 85th percentile), completions
   per week, aging work in progress and a burndown per sprint, for a range of at most two years. A
   card with no history counts from when it was created.

4. **Status sync is opt-in and follows the managed list.** A board turns it on
   (`SyncDeliverableStatus`); a column maps to a deliverable status (`MappedDeliverableStatus`). The
   status is a label from the managed list `key-deliverable.status`, which an Admin can rename, so
   the column is checked against that list when it is saved and follows a rename, rather than being
   fixed by a CHECK. A move changes the linked deliverable only when the mover holds
   `key-deliverables:update` on its project and can see it, decided by the same functions
   `usp_Permission_Require` uses; otherwise the card still moves and the deliverable is left alone.
   The change goes through `usp_KeyDeliverable_SetStatus`, so it is audited and rolled up the usual
   way.

5. **Presence is a heartbeat** (`app.EditSession`, migration 140). A client calls
   `usp_EditSession_Heartbeat` for one of `whiteboard`, `bpmn-diagram`, `note-tab` or `meeting`, as
   viewing or editing; the proc asks for the same read access as that record's own page. It answers
   one row per person (name, mode, last seen), never an email address. A row silent for 45 seconds
   is pruned and never listed. `usp_EditSession_Release` removes only the actor's own tab. Presence
   is not audited: it records no change to anything.

6. **Minutes print layouts are version 1 JSON** (migration 141). A layout is checked in one place
   (`internal.usp_MinutesPrintTemplate_AssertLayout`: well-formed JSON, at most 20,000 characters,
   `version` 1), and the table checks the same. A template is personal (its owner's alone) or shared
   on a project (listed to readers of its minutes, written by its Managers); names are unique and
   there is one default per scope. A meeting can carry its own layout, set by whoever may save its
   minutes.

## Consequences

- A template is a live project: editing it changes what the next clone gets, and deleting it stops
  it being offered.
- Card moves write one more row; the metrics read only the board's own cards and transitions.
- Before this change no card has a start or completion stamp; metrics treat those cards as started
  when created and, for burndown, as finished when they were last changed in the last column.
- A rename in the status list reaches mapped columns; deleting a status stops syncing to it.
- Presence is best effort: a closed tab drops off after 45 seconds, and the table holds only live
  rows.
- Shared templates and a meeting's layout ride on the meetings permission, so an override that hides
  a project's meetings hides its templates too.
