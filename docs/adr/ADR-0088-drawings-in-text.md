# ADR-0088: Drawings in Text

- Status: Accepted (client approval, 2026-12-11)
- Amended by: ADR-0095 (2026-12-17): shapes and pictures in notes sit on one page-wide canvas
- Date: 2026-12-11
- Modules: `components/ui` (rich text, markup), `lib/markup`, `lib/rich-text`, `notes`
- Builds on: ADR-0025 (rich text), ADR-0042 (toolbar names on hover), ADR-0087 (picture markup)

## 1. Context

The picture editor (ADR-0087) gives notes an office-style shape gallery: about 140 shapes and
lines, connection points, a right-click menu, and every action on the keyboard. The client asked
for the same shapes in the rich-text editor, with the keys working there as they do on a picture.
A shape in text is how a page shows a small flow, a decision, a callout or a sketch without
leaving the page for another tool.

Text is HTML that the server sanitises (ADR-0025), and every reader of it (the page, print,
search, the list previews) reads that HTML. A shape must therefore reach the HTML in a form the
sanitiser can check, and must draw the same for the person writing and for everyone reading.

## 2. Decision

1. **A shape goes into a drawing.** The rich-text toolbar (every one, the notebook's included)
   gains a Shapes button: the picture editor's gallery, without the pen, highlighter and text
   tools. Picking a shape or a line puts it into the drawing that is selected, or a new drawing at
   the cursor: a block in the text, 640 × 300 pixels (narrower if the column is), with the shape
   in the middle at its usual size, selected, and the drawing holding the keys.
2. **A drawing is worked on in place, with the picture editor's board.** The tools, the pointer,
   the keys and the right-click menu of ADR-0087 (§2.2 to §2.5) are one shared board
   (`components/ui/markup/markup-board.tsx`); the picture editor and a drawing both use it. A
   drawing offers select, the gallery, pen, highlighter, text and numbered steps, the colours,
   sizes and fills; not redaction, turning or flipping, which only mean something on a picture.
   While a drawing has the keys its toolbar sits in a dock at the foot of the window, so it
   never covers the words round the drawing and nothing moves under the pointer. A corner grip
   (or its arrow keys) sizes the drawing; the marks keep their place on screen.
3. **The keys are the picture editor's.** In a drawing: Delete, Ctrl+Z / Ctrl+Y, Ctrl+X / C / V,
   Ctrl+D, the arrows (Shift: further; Alt: resize), Ctrl+↑ / ↓ to restack, Tab through the marks,
   Enter or F2 to type into a shape, the one-letter tools, 1–6 for the colours, S for the gallery,
   Shift+F10 for the menu. Escape backs out a step at a time and, last, returns to the text with
   the drawing selected there; from the text, Enter goes back into it, and Delete, cut, copy and
   paste act on the whole drawing as on any block. A mark copied on a picture pastes into a
   drawing and back.
4. **One undo.** Each change to a drawing is one step of the text's own undo history, so Ctrl+Z
   in the text or in the drawing walks back through words and shapes alike, the drawing's
   insertion included.
5. **Stored as checked marks; drawn by one function.** In the HTML a drawing is
   `<div data-drawing="[…marks…]" data-width="…" data-height="…">` followed by its SVG. The marks
   use the picture markup schema (ADR-0087), positions as fractions of the drawing. The sanitiser
   reads each mark through that schema (dropping any that does not read, and any redaction),
   bounds the size, writes them out again, removes whatever the element held (its SVG included)
   and draws the SVG again from the marks with `drawingSvg`. The editor shows a drawing with the
   same function, rendered as elements; the page, print and search read the sanitised SVG. No
   SVG anyone sends is ever kept, and no markup string is parsed in the browser.
6. **Shapes read the same everywhere.** `drawingSvg` stretches each gallery outline point by point
   into its box, as the picture's canvas does, so lines keep their width; words wrap inside their
   shape's box; a drawing scales with the column, keeping its proportions.

## 3. Consequences

- The sanitiser's allow-list gains `div` for a drawing only (any other `<div>` is still a
  paragraph) and the SVG elements `drawingSvg` writes, only inside a drawing. The security suite
  checks both, with hostile drawings among its vectors.
- A drawing's words are searchable and name it for a screen reader ("Drawing: Start, Approve?").
- A drawing whose shapes hold no words still counts as content, so it is never saved away as an
  empty field.
- A drawing is heavier than its look: 200 boxes with words come to about 130 KB of HTML, the
  marks and their SVG together. A notebook page's block holds 200,000 characters; a short text
  field (50,000) holds a drawing of about 75 marks and refuses a larger one with its usual "too
  long" message.
- Copying a drawing to another program carries its SVG.
- The shape catalogue, the markup geometry and schema moved from `modules/notes` to `lib/markup`,
  and the gallery to `components/ui/markup`, since the rich-text editor now uses them too. The
  marks' messages moved from `messages.notes.markup` to `messages.markup`.
- Not in this decision: text wrapping round a drawing, grouping marks, and exporting drawings to
  Word.
