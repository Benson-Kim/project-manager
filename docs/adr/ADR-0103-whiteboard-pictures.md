# ADR-0103 — Pictures on a whiteboard

- **Status:** Accepted
- **Date:** 2026-12-30
- **Builds on:** ADR-0026 (file storage) and ADR-0098 (one whiteboard on two screens)
- **Migration:** 164 (`app.WhiteboardFile`)

## Context

A whiteboard refused pictures, because its drawing is one JSON text of at most 800,000 characters and
a picture inside it would fill that at once.

## Decision

1. **Each picture is its own stored file**, owned by its whiteboard through the shared attachments:
   the same upload route, content checks, scan, quota, backup and sweep. PNG, JPEG, GIF and WebP up
   to 10 MB. SVG is refused, because it can carry script.
2. **The drawing only names the file:** `fileId` is `wb-<whiteboard>-<file>`. A save may name only its
   own whiteboard's files. Web embeds stay refused.
3. **The original is stored before the picture counts as part of the drawing, and the editor is given
   that original.** It therefore keeps the picture at its own size, so a crop means the same on every
   screen. Until it is stored the picture is left out of saves and keeps its place through a merge; the
   board counts as unsaved, leaving asks first, and print and "save as a copy" wait for it. Save writes
   the rest of the drawing at once; the picture is saved when its upload ends. An upload that fails
   takes a newly added picture off, and says why.
4. **A picture from another whiteboard, or an opened file, is stored again** with the one it lands on,
   so each whiteboard's access rule covers every picture it shows. One at a time, within the upload
   limit. A failure leaves the picture where it is and it is tried again after growing pauses while the
   board is open. Only one that can never be stored (wrong type, too large, turned down by the file
   check, or no longer there to copy) is taken off.
5. **The stored files follow the drawing** (`usp_Whiteboard_SyncFiles`, inside each save, delete and
   restore). A picture no longer shown is soft-deleted; one shown again by Undo, or by a screen whose
   save came second, comes back within the quota.

## Consequences

- An installed app older than this one shows a whiteboard with pictures as empty and will not save over
  it. The drawing is safe, and shows again once that app is updated; the release note must say so.
- A picture removed from a drawing is not listed in the recycle bin; it returns with Undo or with its
  whiteboard. Its bytes go 30 days after it was removed.
- A deleted project whiteboard can be restored at any age, so the file sweep keeps the pictures its
  drawing shows, and all of its pictures if the drawing cannot be read. They do not count towards the
  quota and stay on disk until the project is deleted. A shared whiteboard cannot be restored, so its
  pictures go after 30 days.
- An unsaved copy downloaded as a file names its pictures but does not contain them.
- A stored picture that fails to load is tried again after growing pauses while the board is open. One
  that is not there is only asked for again after a later change to the board.
- A photo over 10 MB is refused, although the editor on its own would have shrunk it.
- A picture still waiting to be tried again is not in a save or a print on another screen. A copy of the
  whiteboard stores it with the copy, or fails and says why.
- A copy with more pictures than the upload limit allows in a minute waits and goes on, and says so.
