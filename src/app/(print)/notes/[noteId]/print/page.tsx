import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { parseProjectId as parseNoteId } from "@/app/(app)/projects/[id]/project-id";
import { PrintPageBusy } from "@/components/ui/print-page-bar";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { takeUserSlot } from "@/lib/rate-limit";
import { orNotFound } from "@/lib/row-access";
import { NotebookPrint } from "@/modules/notes/components/notebook-print";
import { noteHref, notePrintHref } from "@/modules/notes/note-links";
import { getNoteWorkspace } from "@/modules/notes/repository/notes";

type Params = Promise<{ noteId: string }>;

/** One workspace read per request, shared by the title and the page. */
const load = cache(async (rawNoteId: string) => {
  const session = await auth.requireSession();
  const noteId = parseNoteId(rawNoteId);
  if (noteId === null) notFound();
  if (!takeUserSlot("exports", session.userId).allowed) return null;

  const workspace = await orNotFound(getNoteWorkspace(noteId, session.userId));
  if (workspace.note.ProjectId !== null) redirect(notePrintHref(workspace.note));
  return workspace;
});

/** The notebook's title names the saved PDF. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const loaded = await load((await params).noteId);
  return { title: loaded?.note.Title ?? messages.notes.untitled };
}

/**
 * A shared-space notebook on paper — /notes/[noteId]/print, outside the app
 * shell. A project's notebook prints under its project; one the actor cannot
 * open is not found.
 */
export default async function SharedNotePrintPage({ params }: { params: Params }) {
  const { noteId } = await params;
  const workspace = await load(noteId);
  if (!workspace) {
    const note = { ProjectId: null, NoteId: Number(noteId) };
    return <PrintPageBusy backHref={noteHref(note)} backLabel={messages.notes.backToNotebook} />;
  }
  return <NotebookPrint workspace={workspace} />;
}
