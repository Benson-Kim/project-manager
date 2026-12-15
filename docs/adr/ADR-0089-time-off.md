# ADR-0089: Anyone's Time Off

- Status: Accepted (USER approved 2026-12-10)
- Date: 2026-12-10
- Modules: `todo-items` (calendar, planner, board), `people` (new, from ADR-0083)
- Builds on: ADR-0021, ADR-0024, ADR-0077, ADR-0083; extends migration 101 (non-working days)

## 1. Context

The client wants to record when anyone on the team is away, and to be warned when a to-do falls
on a day its person is out. The prototype calls this "team PTO" and "PTO conflict warnings".

What exists:

- `app.NonWorkingDay` (migration 101) holds one row per day: an app-wide **holiday** (Admin only,
  `UserId NULL`) or the signed-in user's own **vacation** / **off** day (`UserId` set, seen only by
  that user). The calendar and the planner already draw these days, and the dialog already marks a
  run of up to 62 days at once. The days are markers only: nothing moves (`MOVES_WORK` is all false).
- Most people on a project have no account. On the desktop edition there is exactly one account per
  PC (ADR-0032), so "anyone" there means people with **no** account.
- People are free text today (`TodoItem.Assignee`, `DailyActivity.AssignedTo`…). ADR-0083 proposes
  `app.Person`, a directory that need not have an account, but it is not built.

A time-off table keyed on a typed name would add a seventh free-text person column, the very thing
ADR-0083 exists to end. A second table beside `NonWorkingDay` would duplicate its procs, dialog,
markers and tests.

## 2. Decision

### 2.1 Build the directory part of ADR-0083 first

`app.Person` (PersonId, DisplayName, Email unique when set, `UserId NULL` unique when set,
IsActive, the usual audit, soft-delete and RowVer columns) is created as ADR-0083 describes, with
`usp_Person_List`, `_Create`, `_Update` and `_Delete`. A person is added from a "People" list, and
from any assignee picker by typing a name that is not there yet. Each existing account gets its
Person row in the migration. Nothing else of ADR-0083 (Stakeholder, Assignment) is in this change.

### 2.2 Time off is a third scope of the existing non-working day

`app.NonWorkingDay` gains `PersonId INT NULL` (FK to `app.Person`). The scope check becomes:

| Kind | UserId | PersonId | Who sees it |
|---|---|---|---|
| holiday | NULL | NULL | everyone (unchanged) |
| vacation / off, own | set | NULL | that user (unchanged) |
| vacation / off / **sick** / **training**, a person's | NULL | set | everyone who can sign in |

The new kinds `sick` and `training` join `vacation` and `off`. A filtered unique index kept one
row per (PersonId, Date) until migration 148, which lets a person have several entries on one day;
an identical entry (same day, kind and note) is still stored once. `usp_NonWorkingDay_Create`, `_Delete` and `_List` take the new scope.
The dialog gains a "Who" picker (Me / a person / Everyone for a holiday) and a from–to range, which
it already sends as a list of dates. No new table, proc family or dialog.

### 2.3 Who may set it

- An Admin: anyone's.
- A person with an account: their own (as today).
- A Manager on any project the person is assigned to (ADR-0021): that person's.

The procs check this, as `usp_NonWorkingDay_Create` checks the holiday rule today. The note
(120 characters) is shown to the people who may change the day; others see the kind only, so a
reason such as "hospital" is not on everyone's calendar.

### 2.4 To-dos name a person

`TodoItem` gains `AssigneePersonId INT NULL`, converted with the migration-046 pattern: the picker
sets the id, the typed `Assignee` text stays as the fallback for names not yet in the directory,
and a one-off match fills the id where a typed name equals exactly one person. The datasheet's
Assignee cell becomes a person picker that still accepts typing.

### 2.5 Warnings, not blocks

A to-do is **in conflict** when its person is off on a day it occupies: its scheduled slot's day,
else its due date, and for a repeat, each occurrence shown. The conflict is computed in TypeScript
from the rows the views already load plus the window's time off (one `_List` call), like
`isOverdue`. It shows as:

- a warning badge on the list row, the board card, the calendar entry and the planner block;
- a line in the drawer ("Ann is on vacation on 12 Dec") when a date or the assignee is set, with
  the save still allowed;
- "Who's out" on each calendar day that has a person's time off.

Nothing is moved automatically; `MOVES_WORK` stays false.

## 3. Consequences

- One table, one set of procs and one dialog for every kind of day off; holidays and the user's own
  days behave exactly as before.
- The directory lands now, so the later ADR-0083 steps (stakeholders, assignments, the other free-
  text columns) build on it instead of starting over.
- Calendar sync (ADR-0086) can publish time off as all-day events from the same rows.
- Typed assignee names that match no one get no warnings until someone links them to a person.

## 4. Alternatives Rejected

- **A separate `app.TimeOff` table with start and end dates.** Duplicates `NonWorkingDay`'s
  procs, dialog and markers; ranges are already entered as runs of days.
- **Time off keyed on the typed assignee name.** Breaks on spelling and adds another free-text
  person column, against ADR-0083.
- **Blocking a save on a conflict.** People often know better (the work was handed over); a
  warning keeps the information without getting in the way.
