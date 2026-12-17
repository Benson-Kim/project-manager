# ADR-0095 — One canvas per notes page, marks that link, turn, align and group, and the causes of a health colour

- **Status:** Accepted
- **Date:** 2026-12-17
- **Amends:** ADR-0053 (a tab may be empty; a notebook's last tab may go), ADR-0084 (a page's layout
  gains its marks), ADR-0087 and ADR-0088 (the marking-up board and where shapes in notes go)
- **Migrations:** none. One new procedure, `usp_Project_HealthCauses`.

## Context

The client asked, from using notes:

- an inserted shape or picture looks like a canvas of its own inside the page, and the focus border
  went round the words only, so anything inserted looked as if it were outside the note;
- shapes need linking to one another (straight, curved or cornered lines, with words, and a choice
  of what a line does where it crosses another), and shapes and pictures need turning, lining up
  and grouping;
- the last page of a tab or note, and the last tab, could not be deleted;
- on the dashboard, a project's health colour did not say what caused it.

## Decision

1. **The page is the canvas.** A page's layout document has `marks`: shapes, lines, drawings by hand,
   text and pictures placed anywhere on the sheet. They are drawn by the same board picture markup
   and drawings use, over the whole sheet, so there is no box round them. `marks` is left out when
   there are none, so every page saved before this reads as it did.
   - A mark's place is a part of 820 px from the top left of the writing, at a writing width of
     708 px. A narrower screen, the print page and the preview scale the page as a whole, so a mark
     stays by the words it was put beside.
   - The words keep the pointer except on a mark, so there is no drawing mode to enter or leave.
     With a tool in hand the sheet takes the pointer for one mark, then gives it back.
   - The page makes room for its lowest mark.
   - Marks do not move when words are added above them. A picture that should travel with its
     words is set into the text from its right-click menu, as before; one in the text can be placed
     freely from its toolbar.
   - Drawings made before (ADR-0088) keep working and can be moved onto the page. Outside notes
     there is no page, so the Shapes button still makes a drawing in the text.
2. **The focus ring goes round the sheet,** not round the words.
3. **Lines** may have words, and where a line crosses another drawn before it, it can go over with
   an arc, a gap or a square step. A link holds to a side of a shape or picture and follows it when
   it moves, turns or is resized.
4. **Turning** is kept as `angle` in degrees on shapes, text and pictures. **A group** is an id the
   marks share; picking one picks them all, and it lines up and spaces as one thing.
5. **A picture mark's address** passes the same check as a picture in the text, and on a page it must
   be a file kept with notes, so a saved page can never load from elsewhere.
6. **A tab may be empty,** and a note may have no pages and no tabs. Both offer "Add page".
   Restoring a tab takes in pages that are in no tab, and restoring a page that was in no tab puts
   it in the first one, so a page can never be live and not shown.
7. **A health colour opens its causes,** read on the click by `usp_Project_HealthCauses`. It lists
   the overdue items, high risks, budget figures and status report that the rule in
   `ufn_Project_HealthMetrics` counts, under the same permissions and visibility, so it never says
   more than the reader may see. The two state the rule separately; the database test compares them.

## Consequences

- A page's marks are found by search (their words go into the page's search text) and are printed.
- Word-like wrapping applies only to pictures in the text, not to pictures placed on the page.
