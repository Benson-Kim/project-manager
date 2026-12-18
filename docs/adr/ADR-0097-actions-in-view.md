# ADR-0097 — Actions in view, not inside dropdowns

- **Status:** Accepted
- **Date:** 2026-12-17
- **Amends:** STANDARDS §5.3 (actions on a row) and §5.4 (a document in several forms)
- **Migrations:** none. No server change.

## Context

On several screens New, Rename and Delete sat inside the dropdown that lists the records, so people
had to open a list of names to find them. Other actions showed only while the pointer was over a
card, or at the foot of a side panel. The responsibility matrix already kept its dropdown for
switching only, with the actions beside it, and people found them.

## Decision

1. **A dropdown that shows a name or a value only picks one.** It never holds actions.
2. **Actions are buttons in the same row:** New, Rename, then the others, Delete last.
3. **What does not fit moves into one ⋮ at the end of the row**, Delete first and New last.
4. **⋮ is always in view.** It never appears only on hover.
5. **An action is in one place at a time:** in the row or in ⋮, not both.

6. **One bar.** The whiteboard, process diagram, requirement canvas and responsibility pages use the
   same `Toolbar` as every list, lined up with the page title; its view tools sit at the right end.
7. **New sits in the title row.** A page's New button is the plain button at the right end of its
   title row. Where the app bar is the title (/boards, /notes) it goes in the bar, after the
   filters. It is never mixed in among the filters or alone in a row, and an empty list is an
   `EmptyState`, not a line of text.
8. **A record switcher's row is calm.** New makes another record rather than acting on the open
   one, so it says what it makes (New whiteboard) and sits last at the bar's right end, after the
   page's tools. The record is renamed by double-clicking its name, or F2 from the keyboard; the
   name's hint says so. Delete is a small icon beside the name. "Add new" in a picker opens a
   dialog over the page, never a form that pushes the page down. The page's tools (Save, Full
   screen, Print, Export) are one `RowActions` row on one line: on a narrow screen the last go
   into its ⋮ instead of wrapping into ragged rows.

Two shared parts carry this:

- `RowActions` (`src/components/ui/row-actions.tsx`) takes the ordered list and measures its own
  room. Its width does not depend on what it shows, so its neighbours never move. When a focused
  button moves into ⋮, the focus goes with it.
- `RecordSwitcher` (`src/components/ui/record-switcher.tsx`) is the open record's name as a
  dropdown, followed by its `RowActions`. It takes `onRename` and `create` (New), and the page's
  own tools as `middle` and `end`, so it lays out the whole bar.

A button says a short word (Rename); its accessible name and hint say all of it (Rename whiteboard
Site plan).

Right-click menus, pickers of a value, and "+ Add …" at the end of a dropdown in a table cell stay
as they are: the first only repeat actions or act on a shape, the last have no row to put a button
in. The actions on a board or to-do card stay behind its ⋮, since a card is too narrow.

## Alternatives considered

- **Breakpoints instead of measuring.** The same bar is wide on one page and narrow with the left
  menu open, so the window's width does not say whether a button fits.
- **Letting the buttons wrap.** A second row of buttons pushes the drawing or table down.

## Consequences

- Bars hold more buttons. On a narrow window most of them are behind ⋮.
- `DownloadMenu` is gone: Word, PDF and Print are `documentActions` on the row.
- `src/tests/actions-in-view-guardrails.test.ts` fails when a dropdown of names gets an action again,
  or a ⋮ is hidden until hover.
