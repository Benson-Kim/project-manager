# ADR-0087: Picture Markup in Notes

- Status: Accepted
- Amended by: ADR-0095 (2026-12-17): shapes and pictures in notes sit on one page-wide canvas
- Date: 2026-12-11 (amended the same day: connection points, the right-click menu, names on
  hover)
- Modules: `notes`, `file-storage`
- Builds on: ADR-0026 (attachments), ADR-0084 (the notebook workspace)

## 1. Context

Notes already place, crop, style and grade pictures (ADR-0084), but nobody can draw on one. In
project work the picture is usually evidence: a screenshot of a defect, a site photo of a snag, a
drawing with a question on it, a step-by-step how-to. Each of those needs marks: an arrow, a box,
a numbered step, a word. Some need part of the picture hidden before it is shared: a client's
name, an account number, a face. Phone photos often arrive on their side.

## 2. Decision

1. **A picture editor opens from the picture's dock** (Mark up). It offers select, a Shapes
   gallery, pen, highlighter, text, numbered step and redact; six colours (red, amber, green,
   blue, black, white), three sizes and, for shapes, three fills (none, a see-through tint,
   solid); rotate left or right and flip; undo and redo. A mark can be selected, moved, resized
   by its handles (eight on a box, one at each end of a line), restyled, duplicated or deleted.
2. **The Shapes gallery is laid out like an office suite's.** One Shapes button opens a grid of
   about 140 choices in sections: Recently used (the last 20, kept in the browser), Basic
   shapes, Lines (straight, elbow and curved; no head, one or two), Block arrows, Callouts,
   Symbols (tick, cross, warning, information, pin, flag, clock and so on), Flowchart, and Stars
   and banners. The pen, highlighter and text also sit under Lines. Each shape is a path in a
   100 × 100 box drawn to the mark's box, so a shape draws the same in the gallery, the preview
   and the saved copy. Picking a shape while a shape is selected changes that shape (a box into
   a cloud), and the same for lines. A shape can hold wrapped, centred words (up to 500
   characters: Enter, F2 or a double click types into it), so a callout or a flowchart step
   says what it means. Drag draws a shape (Shift keeps its sides equal); a click places one at
   its usual size. Shape names in the stored marks are checked against a pattern, not the
   catalogue, so a page stays readable if a shape is later retired: it draws as a box. Each
   choice shows its name (and its key, where it has one) on hover and keyboard focus, as the
   editor's icon buttons do: names only, under the rule of ADR-0042 (STANDARDS §5.1).
3. **Shapes have connection points, and lines hold to them.** A selected shape shows a point in
   the middle of each side, on its outline (a triangle's slope, a cloud's billow); its resize
   handles sit just outside it, clear of the points. Dragging from a point draws a line in the
   line style last picked; with a line tool, the shape under the pointer shows its points and a
   line's end snaps to one it comes near (the line's ends too, when dragged). A held end is kept
   in the mark (`from` / `to`: the shape and the side), so when the shape is moved, resized,
   changed, turned or flipped the line follows; an elbow or a curve meets a top or bottom point
   square on. Moving the line itself, or deleting its shape, lets go and leaves the end where it
   was.
4. **A right-click opens the mark's menu** (Shift+F10 or the menu key from the keyboard): edit
   text, cut, copy, paste, duplicate; bring to front, bring forward, send backward, send to back;
   change shape; for a shape its fill, for a line its arrowheads and reverse direction; its
   colour; delete. On the bare picture: paste, undo and redo. Each item shows its key.
5. **Everything works from the keyboard**, wherever focus is in the editor (the picture, a
   toolbar button, the title bar), but not while typing, in the gallery or in a menu. S opens the
   gallery (arrow keys move through it, Enter picks, Escape closes); V select, A arrow, L line,
   R box, O oval, P pen, H highlight, T text, N step, X redact; 1–6 for the colours, [ and ] for
   the size, F to flip, Ctrl+[ and Ctrl+] to turn, Ctrl+Z / Ctrl+Y, Ctrl+X / C / V to cut, copy
   and paste, Ctrl+D to duplicate, Ctrl+↑ / ↓ to restack (with Shift, to the front or back),
   Ctrl+S to save, Delete, and Shift+F10 for the menu. The picture takes focus when it opens. On the
   picture, Enter places the tool's mark in the middle (or types into the selected shape or
   label), Tab and Shift+Tab go through the marks, arrows move the selected one (Shift: ten times
   as far) and Alt+arrows resize it. Escape backs out a step at a time: the gallery, the words
   being typed, the drag, the selection, then the editor. Moving through, adding and deleting
   marks is announced.
6. **Marks are stored, not only drawn.** `PageImage` gains `markup` (rotation, flip and the
   marks, positions as fractions of the turned picture) and `originalSrc`. Saving draws a copy of
   the picture with its marks (at most 2,560 px on its longest side) and uploads it as a note
   attachment; `src` points at the copy, `originalSrc` at the untouched picture. Reopening the
   editor starts from the original and the stored marks, so marks stay editable and can be taken
   off (Revert to original). Print, search, pairing, cropping and styling read `src` and need no
   change.
7. **Redaction is permanent.** A picture with a redaction keeps neither its original nor its
   marks: the copy is all there is. The editor asks before saving one. After the page is saved,
   the original attachment is removed, so the hidden part cannot be fetched again by anyone who
   can read the note. Redaction is a solid block or coarse pixels too large to read back.
8. **Unused copies are tidied away.** Each save queues the files it may have left unused (the
   previous copy, a redacted original, the new copy itself in case the page is never saved).
   After the next page save, `purgeNotePicturesAction` removes those that are attachments of this
   note and that no page of the note still points at, in its layout or its text. A duplicated
   picture, or one pasted into the text, is therefore never removed.
9. **Download picture** in the dock saves the picture as shown (the marked-up copy) to attach
   elsewhere.

## 3. Consequences

- Layout JSON grows by the marks; a picture holds at most 200 marks, a pen line 1,000 points, a
  label 200 characters and a shape's words 500, all within `PAGE_LAYOUT_MAX`.
- Marks saved before the gallery (arrow, box, ring) are read as the line and shapes that
  replaced them, so earlier pictures open and edit as before.
- Each save of the editor stores one new image file; the purge keeps that from accumulating.
- The editor's preview and the saved copy are drawn by the same function (`drawPicture`), so the
  page shows exactly what was on screen.
- STANDARDS §5.1 lists the picture editor's names on hover beside the rich-text toolbar's
  (ADR-0042); they reuse its `ToolbarHint`, so they behave the same (delay, Escape, focus).
- A line held to a shape that is gone is let go when the marks next change, never left pointing
  at nothing; a stored hold to an unknown side is dropped when read.
- The editor's tools, pointer, keys and menu are a board shared with drawings in text
  ([ADR-0088](ADR-0088-drawings-in-text.md)); the catalogue, geometry and schema of the marks live
  in `lib/markup` for both.
- Not in this decision: marks that link to to-dos or comments, and blurring faces automatically.
