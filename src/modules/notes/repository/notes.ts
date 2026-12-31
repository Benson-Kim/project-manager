import { execProc } from "@/lib/db";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { drawingWords } from "@/lib/markup/drawing";
import { isAllowedImageSrc } from "@/lib/rich-text/images";
import { htmlToPlainText, sanitizeRichText } from "@/lib/rich-text/sanitize";
import {
  layoutToHtml,
  PAGE_BLOCKS_MAX,
  PAGE_STICKY_MAX,
  pageBlockSchema,
  pageLayoutSchema,
  readPageMarks,
  stickyNoteSchema,
  type PageBlock,
  type StickyNote,
} from "../schemas/page-layout";
import {
  noteListRowSchema,
  noteRowSchema,
  pageLayoutJsonSchema,
  noteSectionCreatedSchema,
  noteSectionRowSchema,
  noteTabRowSchema,
  type CreateNoteSectionValues,
  type CreateNoteTabValues,
  type CreateNoteValues,
  type MoveNoteTabValues,
  type MoveNoteToNotebookValues,
  type NoteListRow,
  type NoteRow,
  type NoteSectionRow,
  type NoteTabRow,
  type NoteWorkspace,
  type ReorderNoteTabsValues,
  type UpdateNoteSectionValues,
  type UpdateNoteTabValues,
  type UpdateNoteValues,
} from "../schemas/note";

/**
 * Notes repository — stored procedures only, zod row parsing (STANDARDS §2.5).
 * Page HTML is sanitised again here and its plain text stored as SearchText,
 * which is what the list searches (ADR-0035). A notebook without a project lives
 * in the shared space every user may read and edit (migration 039).
 */

interface WorkspaceRow extends NoteRow {
  TabsJson: string | null;
  SectionsJson: string | null;
}

/** FOR JSON writes DATETIME2 without a zone; the columns are UTC. */
const utc = (v: unknown) => (typeof v === "string" && !/(Z|[+-]\d\d:\d\d)$/.test(v) ? `${v}Z` : v);

/**
 * Every page read leaves sanitised, so legacy Access markup reaches the editor converted
 * (ADR-0025). The page layout carries HTML of its own, one piece per flow block
 * (ADR-0084), so each of those is sanitised on the way out too.
 */
function toTab(raw: unknown): NoteTabRow {
  const tab = noteTabRowSchema.parse(raw);
  return {
    ...tab,
    Content: tab.Content ? sanitizeRichText(tab.Content) || null : null,
    LayoutJson: cleanLayoutJson(tab.LayoutJson),
  };
}

function cleanLayoutJson(json: string | null): string | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as {
      fontFamily?: unknown;
      fontSize?: unknown;
      blocks?: unknown[];
      stickyNotes?: unknown[];
      marks?: unknown;
    } | null;
    if (!raw || typeof raw !== "object") return null;

    const salvageImage = (img: unknown): Record<string, unknown> | null => {
      if (!img || typeof img !== "object") return null;
      const obj = img as Record<string, unknown>;
      if (typeof obj.src !== "string" || !isAllowedImageSrc(obj.src, "note")) return null;
      const originalSrc =
        typeof obj.originalSrc === "string" && isAllowedImageSrc(obj.originalSrc, "note")
          ? obj.originalSrc
          : null;
      return { ...obj, originalSrc };
    };

    const blocks: PageBlock[] = [];
    if (Array.isArray(raw.blocks)) {
      for (const block of raw.blocks) {
        if (blocks.length >= PAGE_BLOCKS_MAX) break;
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        let candidate: Record<string, unknown> = b;
        if (b.type === "flow") {
          candidate = { ...b, image: salvageImage(b.image) };
        } else if (b.type === "bento" && Array.isArray(b.images)) {
          const safeImages = b.images.map(salvageImage).filter(Boolean);
          if (safeImages.length === 0) continue;
          candidate = { ...b, images: safeImages };
        }
        const parsed = pageBlockSchema.safeParse(candidate);
        if (parsed.success) {
          blocks.push(
            parsed.data.type === "flow"
              ? { ...parsed.data, html: parsed.data.html ? sanitizeRichText(parsed.data.html) : "" }
              : parsed.data,
          );
        } else if (b.type === "flow") {
          // If only the attached image failed schema validation, salvage the text block.
          const textOnly = pageBlockSchema.safeParse({ ...candidate, image: null });
          if (textOnly.success && textOnly.data.type === "flow") {
            blocks.push({
              ...textOnly.data,
              html: textOnly.data.html ? sanitizeRichText(textOnly.data.html) : "",
            });
          }
        }
      }
    }

    const stickyNotes: StickyNote[] = [];
    if (Array.isArray(raw.stickyNotes)) {
      for (const note of raw.stickyNotes) {
        if (stickyNotes.length >= PAGE_STICKY_MAX) break;
        const parsed = stickyNoteSchema.safeParse(note);
        if (parsed.success) stickyNotes.push(parsed.data);
      }
    }

    const layout = pageLayoutSchema.parse({
      fontFamily: raw.fontFamily,
      fontSize: raw.fontSize,
      blocks,
      stickyNotes,
      marks: readPageMarks(raw.marks),
    });
    return JSON.stringify(layout);
  } catch {
    return null;
  }
}

function parseSections(json: string | null): NoteSectionRow[] {
  if (!json) return [];
  return (JSON.parse(json) as unknown[]).map((s) => noteSectionRowSchema.parse(s));
}

function orderJson(order: { id: number; rowVer: number }[]): string {
  return JSON.stringify(order.map((o) => ({ id: o.id, rowVer: o.rowVer })));
}

function parseTabs(json: string | null): NoteTabRow[] {
  if (!json) return [];
  return (JSON.parse(json) as Record<string, unknown>[]).map((t) =>
    toTab({ ...t, CreatedAtUtc: utc(t.CreatedAtUtc), UpdatedAtUtc: utc(t.UpdatedAtUtc) }),
  );
}

export interface NoteListFilters {
  /** Only project-less notebooks (the /notes page's "No project" filter). */
  withoutProject?: boolean;
  /** Only the notes on one shelf (ADR-0084). */
  notebookId?: number | null;
  /** Only the notes on no shelf at all (the list's "Ungrouped" filter). */
  withoutNotebook?: boolean;
}

/** One project's notebooks, or with `projectId` null every notebook the actor may read. */
export async function listNotes(
  params: ListParams,
  actorUserId: number,
  projectId: number | null = null,
  pageSize: number = DEFAULT_PAGE_SIZE,
  filters: NoteListFilters = {},
): Promise<NoteListRow[]> {
  const rows = await execProc<NoteListRow>("usp_Note_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    ...toProcListParams(params, pageSize),
    WithoutProject: filters.withoutProject ?? false,
    NotebookId: filters.notebookId ?? null,
    WithoutNotebook: filters.withoutNotebook ?? false,
  });
  return rows.map((r) => noteListRowSchema.parse(r));
}

export async function getNoteById(noteId: number, actorUserId: number): Promise<NoteRow> {
  const rows = await execProc<NoteRow>("usp_Note_GetById", {
    NoteId: noteId,
    ActorUserId: actorUserId,
  });
  return noteRowSchema.parse(rows[0]);
}

export async function getNoteWorkspace(
  noteId: number,
  actorUserId: number,
): Promise<NoteWorkspace> {
  const rows = await execProc<WorkspaceRow>("usp_Note_GetWithTabs", {
    NoteId: noteId,
    ActorUserId: actorUserId,
  });
  const row = rows[0];
  return {
    note: noteRowSchema.parse(row),
    tabs: parseTabs(row?.TabsJson ?? null),
    sections: parseSections(row?.SectionsJson ?? null),
  };
}

export async function createNote(input: CreateNoteValues, actorUserId: number): Promise<NoteRow> {
  const rows = await execProc<NoteRow>("usp_Note_Create", {
    ProjectId: input.projectId,
    Title: input.title,
    FirstTabTitle: messages.notes.firstPageTitle,
    VisibilityScope: input.visibilityScope ?? "Shared",
    ActorUserId: actorUserId,
  });
  return noteRowSchema.parse(rows[0]);
}

export async function updateNote(input: UpdateNoteValues, actorUserId: number): Promise<NoteRow> {
  const rows = await execProc<NoteRow>("usp_Note_Update", {
    NoteId: input.noteId,
    Title: input.title,
    OwnerName: input.ownerName,
    OwnerPersonId: input.ownerPersonId ?? null,
    StatusKey: input.status,
    TargetDate: input.targetDate,
    TagsJson: input.tags.length ? JSON.stringify(input.tags) : null,
    VisibilityScope: input.visibilityScope ?? null,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return noteRowSchema.parse(rows[0]);
}

export async function deleteNote(
  noteId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_Note_Delete", { NoteId: noteId, RowVer: rowVer, ActorUserId: actorUserId });
}

export async function createNoteTab(
  input: CreateNoteTabValues,
  actorUserId: number,
): Promise<NoteTabRow> {
  const rows = await execProc<NoteTabRow>("usp_NoteTab_Create", {
    NoteId: input.noteId,
    Title: input.title,
    NoteSectionId: input.sectionId,
    ActorUserId: actorUserId,
  });
  return toTab(rows[0]);
}

export async function updateNoteTab(
  input: UpdateNoteTabValues,
  actorUserId: number,
): Promise<NoteTabRow> {
  const html = layoutToHtml(input.layout);
  const content = html ? sanitizeRichText(html) || null : null;
  const layoutJson = pageLayoutJsonSchema.parse(JSON.stringify(input.layout));
  const rows = await execProc<NoteTabRow>("usp_NoteTab_Update", {
    NoteTabId: input.noteTabId,
    Title: input.title,
    Content: content,
    // The words in the page's shapes are found by search as its writing is.
    SearchText:
      [content ? htmlToPlainText(content) : "", drawingWords(input.layout.marks ?? [])]
        .filter(Boolean)
        .join("\n") || null,
    LayoutJson: layoutJson,
    StatusKey: input.status,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return toTab(rows[0]);
}

export async function deleteNoteTab(
  noteTabId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NoteTab_Delete", {
    NoteTabId: noteTabId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

export async function reorderNoteTabs(
  input: ReorderNoteTabsValues,
  actorUserId: number,
): Promise<NoteTabRow[]> {
  const rows = await execProc<NoteTabRow>("usp_NoteTab_Reorder", {
    NoteId: input.noteId,
    OrderJson: orderJson(input.order),
    ActorUserId: actorUserId,
  });
  return rows.map(toTab);
}

export async function moveNoteTab(
  input: MoveNoteTabValues,
  actorUserId: number,
): Promise<NoteTabRow> {
  const rows = await execProc<NoteTabRow>("usp_NoteTab_Move", {
    NoteTabId: input.noteTabId,
    NoteSectionId: input.sectionId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return toTab(rows[0]);
}

/** Puts a note on a shelf, or with a null notebook takes it off one (ADR-0084). */
export async function moveNoteToNotebook(
  input: MoveNoteToNotebookValues,
  actorUserId: number,
): Promise<NoteRow> {
  const rows = await execProc<NoteRow>("usp_Note_MoveToNotebook", {
    NoteId: input.noteId,
    NotebookId: input.notebookId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return noteRowSchema.parse(rows[0]);
}

/** The note's first tab takes every page it already has; a later tab starts with one new page. */
export async function createNoteSection(
  input: CreateNoteSectionValues,
  actorUserId: number,
): Promise<NoteSectionRow & { FirstPageId: number }> {
  const rows = await execProc<unknown>("usp_NoteSection_Create", {
    NoteId: input.noteId,
    Title: input.title,
    PageTitle: input.pageTitle,
    ActorUserId: actorUserId,
  });
  return noteSectionCreatedSchema.parse(rows[0]);
}

export async function updateNoteSection(
  input: UpdateNoteSectionValues,
  actorUserId: number,
): Promise<NoteSectionRow> {
  const rows = await execProc<unknown>("usp_NoteSection_Update", {
    NoteSectionId: input.sectionId,
    Title: input.title,
    PageNumberStyle: input.pageNumberStyle,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return noteSectionRowSchema.parse(rows[0]);
}

export async function deleteNoteSection(
  sectionId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NoteSection_Delete", {
    NoteSectionId: sectionId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

export async function reorderNoteSections(
  input: ReorderNoteTabsValues,
  actorUserId: number,
): Promise<NoteSectionRow[]> {
  const rows = await execProc<unknown>("usp_NoteSection_Reorder", {
    NoteId: input.noteId,
    OrderJson: orderJson(input.order),
    ActorUserId: actorUserId,
  });
  return rows.map((r) => noteSectionRowSchema.parse(r));
}

/** Removes every tab and keeps every page, in the order the tabs showed them. */
export async function ungroupNoteSections(
  input: ReorderNoteTabsValues,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NoteSection_Ungroup", {
    NoteId: input.noteId,
    OrderJson: orderJson(input.order),
    ActorUserId: actorUserId,
  });
}
