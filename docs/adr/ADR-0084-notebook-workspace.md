# ADR-0084: The Notebook Workspace

- Status: Accepted
- Amended by: ADR-0095 (2026-12-17): shapes and pictures in notes sit on one page-wide canvas
- Date: 2026-12-05
- Modules: `notes`, `rich-text`, `shell`
- Builds on: ADR-0016, ADR-0021, ADR-0023, ADR-0024, ADR-0025, ADR-0033, ADR-0035, ADR-0053, ADR-0074, ADR-0078

## 1. Context

The notes workspace was a page list beside one rich-text editor: a page held a title and a single
block of HTML, and a picture could only sit in the text where the editor put it. The new design
turns a page into a sheet people arrange: text and pictures share the sheet, a picture can be
floated into the text, centred, or run past the margins, resized along magnetic guides, cropped
and graded, or paired with a second picture side by side; sticky notes float above the sheet; a
reviews drawer holds comments raised on the page, each with its own status and replies; and the
sheet prints as the page people see.

The design also adds a level above a note. Its tree is Notebook → Note → Tab → Page; ours was
Note (the notebook) → NoteSection (the tab) → NoteTab (the page). Three levels against four.

Constraints the existing system brings:

- **The HTML is load-bearing.** `usp_Note_List` searches `app.NoteTab.SearchText`, cross-links and
  page notes point at pages, and print and the list previews read `Content`. Nothing may stop
  reading HTML.
- **Sanitising is not optional (ADR-0025).** Any HTML that reaches the database goes through
  `sanitizeRichText`, on the server, whichever shape it arrives in.
- **Access is decided in the procedures (ADR-0021, ADR-0024).** New tables and columns are read
  and written only through stored procedures that assert the level and the per-person grant.
- **ADR-0074 deliberately stores no viewport coordinates** for page notes, because a position in
  viewport pixels moves on another screen, at another zoom, or in print.
- **Existing notebooks must keep working.** Every page written before this change has to open,
  read and save exactly as it did.

## 2. Decision

### 2.1 A real notebook level, with notes that may sit on no shelf

`app.Notebook` is a new table: a shelf holding notes, scoped to one project or to the
project-less shared space, exactly like the notes it holds. `app.Note.NotebookId` is **nullable**
and has no default, so every note written before this change reads as ungrouped and the whole
module keeps working with no backfill. Deleting a shelf (Manager, `notes:delete`) soft-deletes the
shelf and sets `NotebookId = NULL` on its notes: a shelf is a way of arranging notes, so removing
it never removes anything anybody wrote.

`usp_Note_MoveToNotebook` refuses a shelf in another project, so a note and its shelf never
disagree about which project they belong to.

### 2.2 The page's layout document is one JSON column

`app.NoteTab.LayoutJson NVARCHAR(MAX)` (`CHECK (ISJSON = 1)`) holds the page's blocks in order:
a flow block (HTML, with an optional picture set into it) or a bento block (two pictures paired),
each picture's placement (align, width, wrap margin), its shape, frame and shadow, its crop (zoom
and pan) and its optics (exposure, clarity, warmth, saturation, preset), plus the page's sticky
notes and its typography.

The alternative was six tables (blocks, pictures, pairs, sticky notes, filters, typography). It
was rejected: the document is read and written whole, always by one page at a time, and never
queried across pages. `app.Whiteboard.BoardJson` already made the same call for the same reason.
A table per concept would buy nothing and cost a transaction of six writes on every save.

**`Content` stays, and stays authoritative for everything outside the workspace.** On save the
server sanitises each flow block, joins them in order, and writes that HTML to `Content` and its
plain text to `SearchText`. Search, print, cross-links and the list previews are untouched, and
the layout and the HTML are written in the same rowversion-guarded statement, so a page is never
half-new. On read, every flow block is sanitised again, as `Content` already was.

### 2.3 Sticky notes sit on the sheet, not on the screen

The sheet is a fixed width. A sticky note's position is stored in sheet pixels, inside
`LayoutJson`, which is a position in the document — the same note is in the same place for
everyone, at any window size, and in print. This is not the viewport coordinate ADR-0074 refused,
and it does not change what `app.PageNote` does: that table stays the app-wide right-click memo,
anchored by key, and is unaffected by this ADR.

### 2.4 Review comments are rows, not JSON

`app.NotePageComment` and `app.NotePageCommentReply` are tables, because unlike layout a comment
moves through statuses on its own (`open`, `approved`, `needs-revision`, `resolved`), is filtered
and counted across a note, carries its own author and time, and takes replies. `QuoteText` keeps a
copy of the words the comment was raised on; it is a copy, not an anchor into the HTML, so editing
the page can never move or break it.

### 2.5 Page status and page numbering

`app.NoteTab.StatusKey` is the page's review chip (`draft`, `in-review`, `needs-revision`,
`approved`), saved with the page. `app.NoteSection.PageNumberStyle` is how a tab numbers its pages
in the footer and in print (`page-x-of-y`, `x-slash-y`, `roman`, `hidden`). Both are nullable:
null reads as `draft` and `page-x-of-y`.

### 2.6 The editor keeps every control it had

The workspace is replaced, the editor's toolbar is not. Every existing control stays —
undo/redo, headings, font family and size, bold, italic, underline, strike, colour, highlight,
lists and checklists, numbering, indents, alignment, links, tables, shading, insert, format
painter, clear formatting and find/replace — and the design's own controls are **added** beside
them: a block-style group (body, quote, inline code), comment on selection, sticky note,
templates and the picture gallery. Nothing is removed.

Inline code is the one change outside the module: `code` was switched on in the shared editor and
`<code>` added to the sanitiser's allowed tags. It carries no attributes and no behaviour, and a
code *block* stays off — that is a whole surface this app does not keep.

### 2.7 The list pages stay

The design has no list page, but `/notes`, `/projects/[id]/notes`, search and cross-links all
depend on one. They stay, and gain the shelf: `usp_Note_List` returns `NotebookId` and
`NotebookName` and takes `@NotebookId` / `@WithoutNotebook`, which the list's Notebook column and
filter use. The same two parameters give the workspace switcher its "Ungrouped" group, so every
note the actor may open is reachable from the tree, shelf or no shelf.

## 3. Consequences

- A page that has never been opened in the new workspace has `LayoutJson NULL`; it is read as a
  single flow block holding its existing HTML, so it opens, edits, saves and prints with nothing
  to migrate.
- Pictures are uploaded through the existing note image upload and referenced by address. Their
  bytes never sit in `LayoutJson`, so a page's layout stays small enough to save in one statement.
- A page's layout is bounded (blocks, sticky notes, block HTML and total JSON all have limits), so
  one save can never be unbounded.
- Everything the workspace writes is audited in-proc and guarded by `RowVer`, as the rest of the
  module already is.
- Renaming a note from the switcher sends that note's own owner, status, target date and tags back
  unchanged: the tree reads them with the note, so a rename never clears what it cannot see.
- The old notebook workspace, its tab strip and their callers are gone; the print route stays and
  now renders the page's blocks, pictures and page number, so paper matches the sheet.
