# ADR-0099 — The Permissions window

- **Status:** Accepted
- **Date:** 2026-12-18
- **Amends:** [ADR-0024](ADR-0024-per-person-permission-overrides.md) (the ⚙ window and the level
  saved with the overrides); STANDARDS §5.1 (one more named exception for hints)
- **Migrations:** none. `usp_ProjectPermission_Set` takes an optional `@AccessLevel`.

## Context

The project team's ⚙ opened a long list of dropdowns, one per section and action. Changing many
cells was slow, it was hard to see what differed from the level, and a role such as "Finance" had
to be built by hand. The client supplied a design: a compact grid with hover controls, row and
column actions, a search, an "Overrides only" filter and role presets. Its top-right legend is left
out.

## Decision

1. **One grid.** All overridable sections, grouped as in the project menu (six groups; Page notes
   and Cross-links under Workspace, To-do alerts under Execution), against View, Add, Edit and
   Delete. A cell shows ✓ or — for the level's default, a green Allow or red Deny pill when it
   differs, and a lock when View is denied. Under the mouse ✕ / Auto / ✓ take the same space.
2. **Actions where they are used.**
   - A section row: Full, Read, Hide and ↺ on hover; a dot when it has custom permissions.
   - A group row: Read-only, Hide and ↺. A column heading: Allow all visible, Deny all visible,
     Reset column to default. Group and column actions change only the rows in view.
   - A right-click (or Shift+F10, or Enter on the keyboard) opens the app's `ContextMenu` with the
     same actions in words. The menu answers the right-click, so the desktop app's own menu does
     not open there.
   - On a touch screen a tap on a cell opens its menu, and rows show a visible ⋮.
   - The hover buttons only repeat the right-click menu, so they are a shortcut on the grid, like
     the right-click menus ADR-0097 leaves as they are. Nothing is reachable only by hovering.
3. **Rules the window keeps.**
   - Picking ✓ on what the level already allows returns the cell to the default.
   - Denying View locks the row. Earlier choices come back if View is allowed again before saving;
     only the View denial is saved.
   - Picking a level keeps the overrides; those that now match the default stop counting.
   - A preset sets its level and replaces every cell. Cancel undoes it. External is not changed:
     the window says when a preset is meant for external members.
   - With "Overrides only" on, a row put back to the default stays until the filter is switched off.
   - ✕ and Esc ask before throwing away unsaved changes; Cancel does not. Esc closes an open menu
     before the window.
4. **The level is saved with the overrides.** `usp_ProjectPermission_Set` takes an optional
   `@AccessLevel`. When given, it is checked against `auth.AccessLevel` and applied to every title
   the person holds in the project, in the same transaction, with its own audit row on the team.
   With several titles the window shows the highest level. Who may save is unchanged, an allowed
   View never raises access, and `usp_Permission_Require` is unchanged.
5. **Hints, by exception.** The window uses `ToolbarHint` (moved to `src/components/ui`; it now
   hides when its area scrolls) to name what a control does: "Deny", "Use the default (yes)",
   "Allow View only", "Needs View", "Has custom permissions", and a cut-off section name in full.
6. **Keyboard and screen readers.** The grid is one Tab stop. Arrows, Home, End and Ctrl+Home/End
   move. Each cell is named by section, action and state ("Delete in Parking lot: allowed"), so
   colour is never the only signal.
7. **Size.** At most 880 px wide with a fixed height; only the rows scroll. Under 640 px the pills
   become icons, names wrap and row actions sit behind ⋮, with no sideways scrolling at 360 px.

## Consequences

- `src/modules/projects/components/permission-matrix.ts` holds the rules as pure functions with
  unit tests; `permission-grid.tsx`, `permission-cell.tsx` and `permission-menu.tsx` draw them.
- `db/tests/project-permission-procs.cjs` checks the level change, its audit and the refusals.
- `ContextMenu` no longer closes itself when React's development mode runs its setup twice.
- A new project section joins its menu group in `project-sections` and appears in the window with
  no further change.
