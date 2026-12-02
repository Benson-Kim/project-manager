# ADR-0078: A Picture's Size Is Two Attributes, Never a Style

- Status: Accepted
- Date: 2026-12-01
- Modules: `lib/rich-text` (`images`, `sanitize`), `components/ui/rich-text` (`extensions`), app styles

## 1. Context

A picture pasted or snipped into a note arrived at the size the clipboard gave it and stayed there.
The client's screenshots are full-screen captures: in a note they fill the page, and there was no
way to make one smaller.

The editor used the stock image node (`@tiptap/extension-image`), which renders an `<img>` and
nothing else. The server-side sanitiser (ADR-0025) allowed `src` and `alt` on an `<img>` and
dropped everything else, so even markup that arrived with a size lost it on save.

The same stored HTML is rendered by the editor, by `RichTextView` (notes, daily activity), inside
datasheet rows, and on the print and PDF routes. Whatever carries the size has to survive all four.

## 2. Decision

1. **The size is `width` and `height` attributes in whole pixels.** `imagePixels`
   (`src/lib/rich-text/images.ts`) is the only reader: it takes `1`-`4000` whole pixels and refuses
   a percentage, a unit, a decimal, a negative and anything else. A `height` without a `width` is
   dropped with it, so a stored size is always one the browser can scale as a pair.
2. **`style` never reaches a picture.** The sanitiser's `img` allow-list is exactly
   `src`, `alt`, `width`, `height`, and there is no `allowedStyles.img` entry. Allowing `style` on
   an `<img>` wholesale would re-open the attribute to everything CSS can express; a validated
   integer attribute cannot carry a payload. The transform (`picture`) keeps `src` untouched, so
   the existing source rule (`isAllowedImageSrc`: this app's own file route only) still decides
   whether the picture survives at all.
3. **The displayed width is capped by CSS, not by the stored number.**
   `.rich-text img { max-width: 100%; height: auto }` was already there and is what makes the size
   safe: a picture stored wider than the column it is rendered in is scaled down whole, in the
   editor, the view, a datasheet row and on paper. The stored `height` is a layout hint; `height:
   auto` is what is drawn.
4. **The editor resizes by dragging a corner.** `Image.configure({ resize: … })` (TipTap 3.31's
   own `ResizableNodeView`) with the four corners, `minWidth: 48` and
   `alwaysPreserveAspectRatio: true`. It commits the rendered size, which the CSS cap has already
   bounded, as the two attributes — never as a style on the stored HTML.
5. **And by keyboard, for anyone without a mouse.** `ResizableNodeView` has no key handling, so
   `PictureResizeKeys` adds Ctrl/Cmd+Shift+Right and Ctrl/Cmd+Shift+Left on a selected picture:
   a tenth of the current width per step (at least 16px), bounded below by 48px and above by the
   editor's own text column (`stepImageWidth`). The proportions are kept from what is on screen.

## 3. Consequences

- A picture stored before this change has no size and keeps rendering at its natural width, capped
  by the column, exactly as before.
- Size is per picture, not per note: the same picture used twice can be two sizes. That is what a
  picture's attributes mean.
- The resize handles are editor-only. Stored HTML is still one `<img>` tag, so the view, datasheet
  and print routes gained markup they have to understand: none.
- An over-wide picture is scaled by the browser rather than re-encoded. The stored file is
  untouched, so the size can be changed again later with nothing lost.

## 4. Alternatives considered

- **Allow `style="width:…"` on `<img>`.** The obvious route, and the reason this ADR exists: a
  style attribute is a sanitiser liability out of proportion to what it buys, and `allowedStyles`
  would have to list and bound every property anyway. An integer attribute is the same capability
  with none of the surface.
- **A custom resizable node of our own.** Rejected once the installed TipTap turned out to carry
  `ResizableNodeView` and width/height attributes already. Our own node would be the same
  behaviour to maintain by hand.
- **Store a percentage of the column.** Reads well on screen, but a datasheet row, a note page and
  an A4 page have three different columns; a pixel size with a CSS cap behaves sensibly in all
  three, a percentage does not.
- **Re-encode the file at the chosen size on save.** Cheaper to render, but destructive: making a
  picture smaller would throw away the pixels needed to make it bigger again.

## 5. Tests

- `src/lib/tests/rich-text-images.test.ts`: what counts as a stored size and what does not, and the
  keyboard step at its bounds (minimum, the editor's width, the stored maximum).
- `src/lib/tests/rich-text-sanitize.test.ts`: a valid size kept and idempotent, and a size that is a
  percentage, a unit, a decimal, a negative, zero, out of range, a height alone or a `style`
  dropped while the picture itself stays.
- `src/components/ui/rich-text/tests/picture-resize.test.ts`: the node is resizable by the corners
  with proportions kept, its size is attributes rather than a style, and the keystroke is bound and
  ignores anything that is not a selected picture.
- `e2e/notes.spec.ts`: a pasted picture resized from the keyboard, saved, and reloaded at the size it
  was left at — which only the saved `width` attribute can do, since a style never survives the
  sanitiser.
