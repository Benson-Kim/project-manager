import { z } from "zod";
import { messages } from "@/lib/messages";
import { visibilityScopeSchema } from "@/lib/visibility";
import { rowVerSchema } from "@/lib/schemas/row-ver";

/**
 * Notebooks — the shelf a note sits on (ADR-0084). A note without one reads as ungrouped, so
 * every notebook made before shelves existed keeps working. A shelf belongs to one project, or
 * to the project-less shared space, exactly like the notes it holds.
 */

export const NOTEBOOK_TITLE_MAX = 255;

const id = z.coerce.number().int().positive();

const title = z
  .string()
  .trim()
  .min(1, messages.errors.VALIDATION)
  .max(NOTEBOOK_TITLE_MAX, messages.errors.VALIDATION);

export const notebookRowSchema = z.object({
  NotebookId: z.number().int(),
  ProjectId: z.number().int().nullable(),
  Title: z.string(),
  SortOrder: z.number().int(),
  RowVer: rowVerSchema,
});

export type NotebookRow = z.infer<typeof notebookRowSchema>;

/**
 * A note as the switcher tree shows it: enough of its own details that renaming it from the tree
 * sends everything else back unchanged.
 */
export const notebookNoteSchema = z.object({
  NoteId: z.number().int(),
  Title: z.string().nullable(),
  OwnerPersonId: z.number().int().positive().nullable().optional(),
  OwnerName: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  StatusKey: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  TargetDate: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  TagsJson: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
  RowVer: rowVerSchema,
});

export type NotebookNote = z.infer<typeof notebookNoteSchema>;

export const notebookListRowSchema = notebookRowSchema.extend({
  NotesJson: z.string().nullable(),
});

export interface NotebookWithNotes extends NotebookRow {
  notes: NotebookNote[];
}

export const createNotebookSchema = z.object({
  projectId: z.preprocess((v) => (v === undefined || v === "" ? null : v), id.nullable()),
  title,
});
export const updateNotebookSchema = z.object({ notebookId: id, title, rowVer: rowVerSchema });
export const deleteNotebookSchema = z.object({ notebookId: id, rowVer: rowVerSchema });

export type CreateNotebookValues = z.output<typeof createNotebookSchema>;
export type UpdateNotebookValues = z.output<typeof updateNotebookSchema>;
