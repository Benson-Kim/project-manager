import { z } from "zod";
import { optionalPersonId } from "@/modules/people/schemas/person-ref";
import type { ListSort } from "@/lib/list-params";
import { actorAccessFields } from "@/lib/auth/actor-access";
import { messages } from "@/lib/messages";
import { visibilityScopeSchema } from "@/lib/visibility";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import {
  PAGE_LAYOUT_MAX,
  PAGE_NUMBER_STYLES,
  PAGE_STATUSES,
  pageLayoutSchema,
} from "./page-layout";

/**
 * Notes — zod contracts (ADR-0035). A Note is a notebook; its pages are NoteTabs.
 * A notebook may group its pages into tabs, NoteSections (ADR-0053).
 * Row schemas mirror the SELECT shapes of the note / note-tab procs; the form
 * schemas are shared by the browser and the Server Actions (FormData strings
 * coerced). Page content is rich text, sanitised on the server (ADR-0025).
 */

export const NOTE_TITLE_MAX = 255;
export const NOTE_RICH_TEXT_MAX = 200_000;
/** A notebook holds at most this many live pages, so a reorder (which names every page) fits. */
export const NOTE_PAGES_MAX = 500;
export const NOTE_REORDER_MAX = NOTE_PAGES_MAX;

const id = z.coerce.number().int().positive();

const title = z
  .string()
  .trim()
  .min(1, messages.errors.VALIDATION)
  .max(NOTE_TITLE_MAX, messages.errors.VALIDATION);

/** The note's own details, as the document panel keeps them (ADR-0084). */
export const NOTE_STATUSES = ["draft", "in-review", "approved", "archived"] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];
export const NOTE_TAGS_MAX = 20;
export const NOTE_TAG_MAX = 40;

export const noteRowSchema = z.object({
  NoteId: z.number().int(),
  ProjectId: z.number().int().nullable(),
  NotebookId: z.number().int().nullable(),
  Title: z.string().nullable(),
  OwnerName: z.string().nullable(),
  OwnerPersonId: z.number().int().positive().nullable().optional(),
  StatusKey: z.enum(NOTE_STATUSES).nullable(),
  TargetDate: z.coerce.date().nullable(),
  TagsJson: z.string().nullable(),
  VisibilityScope: visibilityScopeSchema.optional().default("Shared"),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type NoteRow = z.infer<typeof noteRowSchema>;

export const noteListRowSchema = noteRowSchema.extend({
  ProjectName: z.string().nullable(),
  NotebookName: z.string().nullable(),
  TabCount: z.number().int(),
  LastEditedAtUtc: z.date(),
  TotalCount: z.number().int(),
  ...actorAccessFields,
});

export type NoteListRow = z.infer<typeof noteListRowSchema>;

export const noteTabRowSchema = z.object({
  NoteTabId: z.number().int(),
  NoteId: z.number().int(),
  NoteSectionId: z.number().int().nullable(),
  ProjectId: z.number().int().nullable(),
  Title: z.string().nullable(),
  Content: z.string().nullable(),
  LayoutJson: z.string().nullable(),
  StatusKey: z.enum(PAGE_STATUSES).nullable(),
  SortOrder: z.number().int(),
  CreatedAtUtc: z.coerce.date(),
  UpdatedAtUtc: z.coerce.date().nullable(),
  RowVer: rowVerSchema,
});

export type NoteTabRow = z.infer<typeof noteTabRowSchema>;

export const noteSectionRowSchema = z.object({
  NoteSectionId: z.number().int(),
  NoteId: z.number().int(),
  Title: z.string(),
  PageNumberStyle: z.enum(PAGE_NUMBER_STYLES).nullable(),
  SortOrder: z.number().int(),
  RowVer: rowVerSchema,
});

export type NoteSectionRow = z.infer<typeof noteSectionRowSchema>;

export const noteSectionCreatedSchema = noteSectionRowSchema.extend({
  FirstPageId: z.number().int(),
});

export interface NoteWorkspace {
  note: NoteRow;
  tabs: NoteTabRow[];
  sections: NoteSectionRow[];
}

/** No project id (absent, null or "") makes a notebook in the project-less shared space. */
export const createNoteSchema = z.object({
  projectId: z.preprocess((v) => (v === undefined || v === "" ? null : v), id.nullable()),
  title,
  visibilityScope: visibilityScopeSchema.optional(),
});
const tags = z
  .array(z.string().trim().min(1).max(NOTE_TAG_MAX))
  .max(NOTE_TAGS_MAX)
  .nullish()
  .transform((v) => v ?? []);

export const updateNoteSchema = z.object({
  noteId: id,
  title,
  ownerPersonId: optionalPersonId.optional(),
  ownerName: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => v || null),
  status: z
    .enum(NOTE_STATUSES)
    .nullish()
    .transform((v) => v ?? null),
  targetDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish()
    .transform((v) => v || null),
  tags,
  visibilityScope: visibilityScopeSchema.optional(),
  rowVer: rowVerSchema,
});
export const deleteNoteSchema = z.object({ noteId: id, rowVer: rowVerSchema });

const optionalId = z.preprocess((v) => (v === undefined || v === "" ? null : v), id.nullable());

export const createNoteTabSchema = z.object({ noteId: id, title, sectionId: optionalId });
/**
 * Saving a page saves its whole layout document (ADR-0084): the blocks, their pictures and the
 * sticky notes, plus the review status. The HTML the rest of the app reads — search, print, the
 * list previews — is the page's flow blocks joined, so it is derived here and never sent twice.
 */
export const updateNoteTabSchema = z.object({
  noteTabId: id,
  title,
  layout: pageLayoutSchema.refine(
    (l) =>
      l.blocks.reduce((n, b) => n + (b.type === "flow" ? b.html.length : 0), 0) <=
      NOTE_RICH_TEXT_MAX,
    messages.richText.tooLong,
  ),
  status: z
    .enum(PAGE_STATUSES)
    .nullish()
    .transform((v) => v ?? null),
  rowVer: rowVerSchema,
});

/** The layout as it travels to the database: at most PAGE_LAYOUT_MAX of JSON. */
export const pageLayoutJsonSchema = z.string().max(PAGE_LAYOUT_MAX, messages.richText.tooLong);
export const deleteNoteTabSchema = z.object({ noteTabId: id, rowVer: rowVerSchema });

const order = z
  .array(z.object({ id, rowVer: rowVerSchema }))
  .max(NOTE_REORDER_MAX)
  .refine(
    (items) => new Set(items.map((i) => i.id)).size === items.length,
    messages.errors.VALIDATION,
  );

export const reorderNoteTabsSchema = z.object({ noteId: id, order });
export const moveNoteTabSchema = z.object({ noteTabId: id, sectionId: id, rowVer: rowVerSchema });
export const moveNoteToNotebookSchema = z.object({
  noteId: id,
  notebookId: optionalId,
  rowVer: rowVerSchema,
});

export const createNoteSectionSchema = z.object({ noteId: id, title, pageTitle: title });
export const updateNoteSectionSchema = z.object({
  sectionId: id,
  title,
  pageNumberStyle: z
    .enum(PAGE_NUMBER_STYLES)
    .nullish()
    .transform((v) => v ?? null),
  rowVer: rowVerSchema,
});
export const deleteNoteSectionSchema = z.object({ sectionId: id, rowVer: rowVerSchema });
export const reorderNoteSectionsSchema = z.object({ noteId: id, order });
export const ungroupNoteSectionsSchema = z.object({ noteId: id, order: order.min(1) });

export type CreateNoteValues = z.output<typeof createNoteSchema>;
export type UpdateNoteValues = z.output<typeof updateNoteSchema>;
export type CreateNoteTabValues = z.output<typeof createNoteTabSchema>;
export type UpdateNoteTabValues = z.output<typeof updateNoteTabSchema>;
export type ReorderNoteTabsValues = z.output<typeof reorderNoteTabsSchema>;
export type MoveNoteTabValues = z.output<typeof moveNoteTabSchema>;
export type MoveNoteToNotebookValues = z.output<typeof moveNoteToNotebookSchema>;
export type CreateNoteSectionValues = z.output<typeof createNoteSectionSchema>;
export type UpdateNoteSectionValues = z.output<typeof updateNoteSectionSchema>;

/**
 * The orders usp_Note_List applies (ADR-0016, ADR-0035). Null default: the proc
 * falls back to NoteId, the order the notebooks were made in.
 */
export const NOTE_SORT: ListSort = {
  columns: ["Title", "ProjectName", "NotebookName", "TabCount", "LastEditedAtUtc"],
  default: null,
};
