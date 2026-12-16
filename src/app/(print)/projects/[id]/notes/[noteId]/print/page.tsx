import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { parseProjectId } from "@/app/(app)/projects/[id]/project-id";
import { PrintPageBusy } from "@/components/ui/print-page-bar";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { guardProjectScope } from "@/lib/project-page-helpers";
import { takeUserSlot } from "@/lib/rate-limit";
import { orNotFound } from "@/lib/row-access";
import { NotebookPrint } from "@/modules/notes/components/notebook-print";
import { noteHref } from "@/modules/notes/note-links";
import { getNoteWorkspace } from "@/modules/notes/repository/notes";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";

type Params = Promise<{ id: string; noteId: string }>;

/** One workspace read per request, shared by the title and the page. */
const load = cache(async (rawProjectId: string, rawNoteId: string) => {
  const session = await auth.requireSession();
  const projectId = parseProjectId(rawProjectId);
  const noteId = parseProjectId(rawNoteId);
  if (projectId === null || noteId === null) notFound();
  if (!takeUserSlot("exports", session.userId).allowed) return null;

  const [workspace, allows] = await Promise.all([
    orNotFound(getNoteWorkspace(noteId, session.userId)),
    getProjectPermissions(projectId, session.userId),
  ]);
  if (!allows("notes:read")) notFound();
  if (!guardProjectScope(workspace.note, projectId)) notFound();
  return workspace;
});

/** The notebook's title names the saved PDF. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id, noteId } = await params;
  const loaded = await load(id, noteId);
  return { title: loaded?.note.Title ?? messages.notes.untitled };
}

/**
 * A project's notebook on paper — /projects/[id]/notes/[noteId]/print, outside
 * the app shell. A notebook of another project, or one the actor can't open,
 * is not found.
 */
export default async function ProjectNotePrintPage({ params }: { params: Params }) {
  const { id, noteId } = await params;
  const workspace = await load(id, noteId);
  if (!workspace) {
    const note = { ProjectId: parseProjectId(id), NoteId: Number(noteId) };
    return <PrintPageBusy backHref={noteHref(note)} backLabel={messages.notes.backToNotebook} />;
  }
  return <NotebookPrint workspace={workspace} />;
}
