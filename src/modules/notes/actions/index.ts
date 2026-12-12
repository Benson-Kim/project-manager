"use server";

import { z } from "zod";
import { action } from "@/lib/action";
import { listAttachments, removeAttachment } from "@/modules/file-storage/repository/attachments";
import { mentionsFile } from "../notebook/picture-files";
import {
  createNote,
  createNoteSection,
  createNoteTab,
  deleteNote,
  deleteNoteSection,
  deleteNoteTab,
  getNoteWorkspace,
  moveNoteTab,
  moveNoteToNotebook,
  reorderNoteSections,
  reorderNoteTabs,
  ungroupNoteSections,
  updateNote,
  updateNoteSection,
  updateNoteTab,
} from "../repository/notes";
import {
  createNoteSchema,
  createNoteSectionSchema,
  createNoteTabSchema,
  deleteNoteSchema,
  deleteNoteSectionSchema,
  deleteNoteTabSchema,
  moveNoteTabSchema,
  moveNoteToNotebookSchema,
  reorderNoteSectionsSchema,
  reorderNoteTabsSchema,
  ungroupNoteSectionsSchema,
  updateNoteSchema,
  updateNoteSectionSchema,
  updateNoteTabSchema,
} from "../schemas/note";
import { createNotebook, deleteNotebook, updateNotebook } from "../repository/notebooks";
import {
  createNotebookSchema,
  deleteNotebookSchema,
  updateNotebookSchema,
} from "../schemas/notebook";
import {
  createPageComment,
  deletePageComment,
  replyToPageComment,
  setPageCommentStatus,
} from "../repository/page-comments";
import {
  createPageCommentSchema,
  deletePageCommentSchema,
  replyToPageCommentSchema,
  setPageCommentStatusSchema,
} from "../schemas/page-comment";

/**
 * Notes actions (ADR-0035). The project level is checked in-proc (ADR-0021) and every
 * write is audited in-proc. Contributors create and edit; deletes need a Manager.
 * Tabs group a notebook's pages (ADR-0053); removing them keeps every page, so it is an edit.
 */

export const createNoteAction = action({
  name: "notes.create",
  schema: createNoteSchema,
  permission: "notes:create",
  handler: (input, ctx) => createNote(input, ctx.session.userId),
});

export const updateNoteAction = action({
  name: "notes.update",
  schema: updateNoteSchema,
  permission: "notes:update",
  handler: (input, ctx) => updateNote(input, ctx.session.userId),
});

export const deleteNoteAction = action({
  name: "notes.delete",
  schema: deleteNoteSchema,
  permission: "notes:delete",
  handler: async (input, ctx) => {
    await deleteNote(input.noteId, input.rowVer, ctx.session.userId);
    return { noteId: input.noteId };
  },
});

export const createNoteTabAction = action({
  name: "notes.page-create",
  schema: createNoteTabSchema,
  permission: "notes:create",
  handler: (input, ctx) => createNoteTab(input, ctx.session.userId),
});

export const updateNoteTabAction = action({
  name: "notes.page-update",
  schema: updateNoteTabSchema,
  permission: "notes:update",
  handler: (input, ctx) => updateNoteTab(input, ctx.session.userId),
});

export const deleteNoteTabAction = action({
  name: "notes.page-delete",
  schema: deleteNoteTabSchema,
  permission: "notes:delete",
  handler: async (input, ctx) => {
    await deleteNoteTab(input.noteTabId, input.rowVer, ctx.session.userId);
    return { noteTabId: input.noteTabId };
  },
});

export const reorderNoteTabsAction = action({
  name: "notes.page-reorder",
  schema: reorderNoteTabsSchema,
  permission: "notes:update",
  handler: (input, ctx) => reorderNoteTabs(input, ctx.session.userId),
});

export const moveNoteTabAction = action({
  name: "notes.page-move",
  schema: moveNoteTabSchema,
  permission: "notes:update",
  handler: (input, ctx) => moveNoteTab(input, ctx.session.userId),
});

export const moveNoteToNotebookAction = action({
  name: "notes.shelve",
  schema: moveNoteToNotebookSchema,
  permission: "notes:update",
  handler: (input, ctx) => moveNoteToNotebook(input, ctx.session.userId),
});

export const createNotebookAction = action({
  name: "notes.notebook-create",
  schema: createNotebookSchema,
  permission: "notes:create",
  handler: (input, ctx) => createNotebook(input, ctx.session.userId),
});

export const updateNotebookAction = action({
  name: "notes.notebook-update",
  schema: updateNotebookSchema,
  permission: "notes:update",
  handler: (input, ctx) => updateNotebook(input, ctx.session.userId),
});

export const deleteNotebookAction = action({
  name: "notes.notebook-delete",
  schema: deleteNotebookSchema,
  permission: "notes:delete",
  handler: async (input, ctx) => {
    await deleteNotebook(input.notebookId, input.rowVer, ctx.session.userId);
    return { notebookId: input.notebookId };
  },
});

export const createPageCommentAction = action({
  name: "notes.comment-create",
  schema: createPageCommentSchema,
  permission: "notes:update",
  handler: (input, ctx) => createPageComment(input, ctx.session.userId),
});

export const setPageCommentStatusAction = action({
  name: "notes.comment-status",
  schema: setPageCommentStatusSchema,
  permission: "notes:update",
  handler: async (input, ctx) => {
    await setPageCommentStatus(input.commentId, input.status, input.rowVer, ctx.session.userId);
    return { commentId: input.commentId, status: input.status };
  },
});

export const deletePageCommentAction = action({
  name: "notes.comment-delete",
  schema: deletePageCommentSchema,
  permission: "notes:delete",
  handler: async (input, ctx) => {
    await deletePageComment(input.commentId, input.rowVer, ctx.session.userId);
    return { commentId: input.commentId };
  },
});

export const replyToPageCommentAction = action({
  name: "notes.comment-reply",
  schema: replyToPageCommentSchema,
  permission: "notes:update",
  handler: (input, ctx) => replyToPageComment(input, ctx.session.userId),
});

export const createNoteSectionAction = action({
  name: "notes.tab-create",
  schema: createNoteSectionSchema,
  permission: "notes:create",
  handler: (input, ctx) => createNoteSection(input, ctx.session.userId),
});

export const updateNoteSectionAction = action({
  name: "notes.tab-update",
  schema: updateNoteSectionSchema,
  permission: "notes:update",
  handler: (input, ctx) => updateNoteSection(input, ctx.session.userId),
});

export const deleteNoteSectionAction = action({
  name: "notes.tab-delete",
  schema: deleteNoteSectionSchema,
  permission: "notes:delete",
  handler: async (input, ctx) => {
    await deleteNoteSection(input.sectionId, input.rowVer, ctx.session.userId);
    return { sectionId: input.sectionId };
  },
});

export const reorderNoteSectionsAction = action({
  name: "notes.tab-reorder",
  schema: reorderNoteSectionsSchema,
  permission: "notes:update",
  handler: (input, ctx) => reorderNoteSections(input, ctx.session.userId),
});

export const ungroupNoteSectionsAction = action({
  name: "notes.tab-remove-all",
  schema: ungroupNoteSectionsSchema,
  permission: "notes:update",
  handler: async (input, ctx) => {
    await ungroupNoteSections(input, ctx.session.userId);
    return { noteId: input.noteId };
  },
});

/**
 * Removes pictures a note's pages no longer use (ADR-0087): a marked-up copy replaced by a newer
 * one, and a redacted picture's original, which must not stay reachable once it is hidden. Only
 * files attached to this note, and only once no page of the note (its layout or its text) still
 * points at them, so a duplicated picture or one pasted into the text is never pulled out.
 */
export const purgeNotePicturesAction = action({
  name: "notes.picture-purge",
  schema: z.object({
    noteId: z.coerce.number().int().positive(),
    fileAttachmentIds: z.array(z.number().int().positive()).min(1).max(50),
  }),
  permission: "notes:update",
  handler: async (input, ctx) => {
    const userId = ctx.session.userId;
    const { tabs } = await getNoteWorkspace(input.noteId, userId);
    const texts = tabs.flatMap((tab) => [tab.LayoutJson, tab.Content]);
    const files = await listAttachments("note", input.noteId, userId);
    const removed: number[] = [];
    for (const id of new Set(input.fileAttachmentIds)) {
      const file = files.find((f) => f.FileAttachmentId === id);
      if (!file || mentionsFile(texts, id)) continue;
      await removeAttachment("note", id, file.RowVer, userId);
      removed.push(id);
    }
    return { removed };
  },
});
