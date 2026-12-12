# ADR-0093 — Page templates people own

Status: Proposed · 2026-12-11 · Session: PMO product design
Builds on ADR-0021 (per-project access levels), ADR-0024 (per-person overrides), ADR-0025 (rich
text), ADR-0084 (the notebook workspace) and ADR-0092 (minutes print templates, whose sharing
rules this follows).

## Context

A notebook page's Insert > Templates offered four fixed templates written into the app, with demo
content in them. Nobody could change one, add their own, share one with their team or take one
they never use out of the menu. A template that knew the page it landed on (the date, the project,
the notebook) had to be filled in by hand every time.

## Decision

1. **Templates are saved rows** (`app.NotePageTemplate`, migration 142): a name, a description, the
   page title it gives, a typeface and size, and the page text as sanitised HTML. A template
   without a project is personal to its owner; one with a project is shared with that project's
   members. A name is unique within its scope; a scope holds at most 100. The scope is chosen
   when a template is first saved and does not change after.
2. **Who may do what follows minutes print templates exactly.** A personal template is read and
   written by its owner only; anyone else gets "not found". A shared template is listed to members
   who may read the project's notes (`ufn_AccessLevel_Resolve`, `ufn_Permission_CanRead`), and
   shared, changed or removed only by a Manager of the project (`usp_Project_AssertAccess`).
   Changes check the row version, and every write is audited.
3. **The starters stay in the app** as neutral outlines (meeting notes, decision record, project
   brief, retrospective, blank with heading). People copy one to make it their own. Hiding a
   starter is a per-person mark (`app.NotePageTemplateHiddenStarter`), keyed by the session's own
   user, so it never changes anyone else's menu.
4. **Placeholders are plain text tokens**, `{{name}}`, from one list in the notes module: today,
   project name, notebook name, tab name, author and page title. The list drives the picker, the
   editor's highlighting, the preview and the filling-in. When a template is used, the title is
   filled first, then the page text, where every value is HTML-escaped; dates are YYYY-MM-DD; a
   token of any other name stays exactly as typed. Today is the viewer's day, passed in by the
   server, and is display only.
5. **The HTML is sanitised on the server before every write**: in the action's schema and again in
   the repository right before the proc runs, and pictures are taken out (a picture belongs to the
   page it was put on). Templates are shown only through the server-rendered rich-text view or the
   app's own editor.
6. **A refused save never reloads the page.** A template changed elsewhere goes to the shared
   conflict dialog: keep a copy, save as a new template, or discard and load the newer one.

## Consequences

- People shape the templates they use, and a team's manager can give the whole project a common
  set, without a release of the app.
- Pages made from a template keep their own copy; changing or removing a template never touches
  them.
- A new placeholder is one entry in the list plus where its value comes from on the page.
- A template's scope cannot be moved after it is saved; a person duplicates it instead.
