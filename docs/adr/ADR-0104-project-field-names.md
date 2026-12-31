# ADR-0104 — Names for the built-in project fields

- **Status:** Accepted
- **Date:** 2026-12-31
- **Builds on:** ADR-0022 (who edits shared lists) and ADR-0067 (column names)
- **Migration:** 165 (`app.ProjectFieldLabel`)

## Context

A project has four built-in yes/no fields, shown only by the letters DO, DA, DAS and A1. People want
to call them something else. Nothing computes with them, filters by them or exports them.

## Decision

1. **A name is a label over a stable key.** `app.ProjectFieldLabel` holds one row per renamed field.
   A field without a row reads as its original name, and typing the original name removes the row.
   Columns, values, form names and procedure parameters do not change.
2. **The names belong to the installation, not to a project.** The new-project form has no project to
   take them from, and the four fields are built into every project. This differs from list columns
   (ADR-0067), which are per project.
3. **All four are saved together** by `usp_ProjectFieldLabel_Save`, under an application lock, all or
   nothing, so two names can swap. The four resulting names differ ignoring case.
4. **Who:** an Admin or a Manager of a live project, the rule of the shared dropdown lists
   (`dbo.ufn_LookupList_CanEdit`). Anyone signed in reads the names.
5. **Concurrency:** each name carries its row version, and the save sends the versions the person
   loaded. A name changed, added or removed since is a conflict; what was typed is kept.
6. **Audit:** one row per name that changed, with the old and the new name.

## Consequences

- An installed version without this shows the letters and saves the same values.
- A project's history still names the columns DO, DA, DAS and A1.
- The financial documents with the same letters are separate and keep their own names.
- Names per project would need a `ProjectId` in the table and a rule for the new-project form.
