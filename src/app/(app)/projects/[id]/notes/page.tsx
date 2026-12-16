import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { withNonOutageFallback } from "@/lib/fallback";
import { flattenSearchParams, initialViewOf, parseListParams } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNotFound } from "@/lib/row-access";
import { NewNoteButton } from "@/modules/notes/components/new-note-button";
import { NotesView } from "@/modules/notes/components/notes-view";
import { parseNotebookFilter } from "@/modules/notes/notebook-filter-params";
import { listNotebooks } from "@/modules/notes/repository/notebooks";
import { listNotes } from "@/modules/notes/repository/notes";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { parseProjectId } from "../project-id";
import { NOTE_SORT } from "@/modules/notes/schemas/note";

export const metadata: Metadata = {
  title: `${messages.notes.title} — ${messages.app.name}`,
};

/** Notes list — /projects/[id]/notes: the project's notebooks; a title opens the workspace. */
export default async function NotesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const raw = await searchParams;
  const flat = flattenSearchParams(raw);
  const listParams = parseListParams(raw, NOTE_SORT);

  const hasNotebookParam = Boolean(flat.notebook?.trim());
  // When no ?notebook= filter is active, listNotes can execute immediately in parallel with notebooks.
  const [notebooks, preference, allows, prefetchedRows] = await Promise.all([
    orNotFound(listNotebooks(session.userId, projectId)),
    withNonOutageFallback(
      getListPreference(session.userId, "notes"),
      "projectNotes.listPref",
      null,
    ),
    getProjectPermissions(projectId, session.userId),
    hasNotebookParam
      ? Promise.resolve(null)
      : orNotFound(
          listForView(listParams, (p, size) => listNotes(p, session.userId, projectId, size, {})),
        ),
  ]);
  if (!allows("notes:read")) notFound();
  const notebookFilter = parseNotebookFilter(flat.notebook, notebooks);
  const rows =
    prefetchedRows ??
    (await orNotFound(
      listForView(listParams, (p, size) =>
        listNotes(p, session.userId, projectId, size, {
          notebookId: notebookFilter.notebookId,
          withoutNotebook: notebookFilter.withoutNotebook,
        }),
      ),
    ));

  const newNote = allows("notes:create") ? <NewNoteButton projectId={projectId} /> : undefined;

  return (
    <>
      <PageHeader title={messages.notes.title} action={newNote} />
      <div className="mt-3 flex flex-col flex-1">
        <NotesView
          rows={rows}
          totalCount={rows[0]?.TotalCount ?? 0}
          page={listParams.page}
          initialView={initialViewOf(listParams.view, preference?.viewMode)}
          layout={preference?.layout}
          filtersActive={Boolean(listParams.q) || notebookFilter.active}
          notebookOptions={notebooks}
          newItemAction={newNote}
        />
      </div>
    </>
  );
}
