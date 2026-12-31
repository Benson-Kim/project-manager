import { execProc } from "@/lib/db";
import { NOTE_PAGES_MAX } from "../schemas/note";
import { listNotes } from "./notes";
import {
  notebookListRowSchema,
  notebookNoteSchema,
  notebookRowSchema,
  type CreateNotebookValues,
  type NotebookNote,
  type NotebookRow,
  type NotebookWithNotes,
  type UpdateNotebookValues,
} from "../schemas/notebook";

/**
 * Notebooks repository — stored procedures only, zod row parsing (STANDARDS §2.5).
 * A shelf lists the notes on it; deleting a shelf keeps its notes and leaves them ungrouped
 * (ADR-0084), so nothing written is ever lost with a shelf.
 */

/** One project's shelves, or with `projectId` null every shelf the actor may read. */
export async function listNotebooks(
  actorUserId: number,
  projectId: number | null = null,
): Promise<NotebookWithNotes[]> {
  const rows = await execProc<unknown>("usp_Notebook_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return rows.map((raw) => {
    const row = notebookListRowSchema.parse(raw);
    const notes = row.NotesJson
      ? (JSON.parse(row.NotesJson) as unknown[]).map((n) => notebookNoteSchema.parse(n))
      : [];
    return { ...notebookRowSchema.parse(row), notes };
  });
}

/**
 * The notes on no shelf at all, for the switcher tree's "Ungrouped" group: the same list proc the
 * notes page uses, so one actor never sees a note they could not open there.
 */
export async function listUngroupedNotes(
  actorUserId: number,
  projectId: number | null,
): Promise<NotebookNote[]> {
  const rows = await listNotes(
    { page: 1, q: undefined, dir: "asc" },
    actorUserId,
    projectId,
    NOTE_PAGES_MAX,
    { withoutNotebook: true, withoutProject: projectId === null },
  );
  return rows.map((row) => ({
    NoteId: row.NoteId,
    Title: row.Title,
    OwnerName: row.OwnerName,
    OwnerPersonId: row.OwnerPersonId,
    StatusKey: row.StatusKey,
    TargetDate: row.TargetDate ? row.TargetDate.toISOString().slice(0, 10) : null,
    TagsJson: row.TagsJson,
    VisibilityScope: row.VisibilityScope,
    RowVer: row.RowVer,
  }));
}

export async function createNotebook(
  input: CreateNotebookValues,
  actorUserId: number,
): Promise<NotebookRow> {
  const rows = await execProc<unknown>("usp_Notebook_Create", {
    ProjectId: input.projectId,
    Title: input.title,
    ActorUserId: actorUserId,
  });
  return notebookRowSchema.parse(rows[0]);
}

export async function updateNotebook(
  input: UpdateNotebookValues,
  actorUserId: number,
): Promise<NotebookRow> {
  const rows = await execProc<unknown>("usp_Notebook_Update", {
    NotebookId: input.notebookId,
    Title: input.title,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
  return notebookRowSchema.parse(rows[0]);
}

export async function deleteNotebook(
  notebookId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_Notebook_Delete", {
    NotebookId: notebookId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}
