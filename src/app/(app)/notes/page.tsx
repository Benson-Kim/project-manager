import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { withNonOutageFallback } from "@/lib/fallback";
import { flattenSearchParams, initialViewOf, parseListParams } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { getListPreference } from "@/lib/repositories/view-preference";
import { NewNoteButton } from "@/modules/notes/components/new-note-button";
import { NotesView } from "@/modules/notes/components/notes-view";
import { parseNotebookFilter } from "@/modules/notes/notebook-filter-params";
import { listNotebooks } from "@/modules/notes/repository/notebooks";
import { listNotes } from "@/modules/notes/repository/notes";
import { NOTE_SORT } from "@/modules/notes/schemas/note";
import { filteredProjectId, parseProjectFilter } from "@/modules/projects/project-options";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listProjectOptions } from "@/modules/projects/repository/projects";

export const metadata: Metadata = {
  title: `${messages.notes.title} — ${messages.app.name}`,
};

/**
 * Global notes page (top-level nav, /notes): every notebook the actor may read,
 * from their projects and from the project-less shared space (migration 039,
 * ADR-0035 amendment). `?project=<id>|none` narrows the list. New notebook goes
 * to the filtered project, or to the shared space when no project is filtered.
 */
export default async function GlobalNotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const raw = await searchParams;
  const listParams = parseListParams(raw, NOTE_SORT);

  const flat = flattenSearchParams(raw);
  const hasProjectFilter = Boolean(flat.project?.trim());
  const hasNotebookFilter = Boolean(flat.notebook?.trim());

  const [projectOptions, preference, prefetchedNotebooks, prefetchedRows, prefetchedAllows] =
    await Promise.all([
      listProjectOptions(session.userId),
      withNonOutageFallback(getListPreference(session.userId, "notes"), "notes.listPref", null),
      !hasProjectFilter ? listNotebooks(session.userId, null) : Promise.resolve(null),
      !hasProjectFilter && !hasNotebookFilter
        ? listForView(listParams, (p, size) => listNotes(p, session.userId, null, size, {}))
        : Promise.resolve(null),
      !hasProjectFilter ? getProjectPermissions(null, session.userId) : Promise.resolve(null),
    ]);
  const projectFilter = parseProjectFilter(flat.project, projectOptions);
  const targetProjectId = filteredProjectId(projectFilter);

  const notebooks = prefetchedNotebooks ?? (await listNotebooks(session.userId, targetProjectId));
  const notebookFilter = parseNotebookFilter(flat.notebook, notebooks);

  const [rows, allows] =
    prefetchedRows !== null && prefetchedAllows !== null
      ? [prefetchedRows, prefetchedAllows]
      : await Promise.all([
          listForView(listParams, (p, size) =>
            listNotes(p, session.userId, targetProjectId, size, {
              withoutProject: projectFilter.kind === "none",
              notebookId: notebookFilter.notebookId,
              withoutNotebook: notebookFilter.withoutNotebook,
            }),
          ),
          prefetchedAllows ?? getProjectPermissions(targetProjectId, session.userId),
        ]);

  const newNote = allows("notes:create") ? (
    <NewNoteButton projectId={targetProjectId} />
  ) : undefined;

  return (
    <>
      {/* The top bar shows the title; the page still needs its heading for assistive tech. */}
      <h1 className="sr-only">{messages.notes.title}</h1>
      {newNote ? <div className="flex justify-end pt-3">{newNote}</div> : null}
      <div className="mt-3 flex flex-col flex-1">
        <NotesView
          rows={rows}
          totalCount={rows[0]?.TotalCount ?? 0}
          page={listParams.page}
          initialView={initialViewOf(listParams.view, preference?.viewMode)}
          layout={preference?.layout}
          filtersActive={
            Boolean(listParams.q) || projectFilter.kind !== "all" || notebookFilter.active
          }
          projectFilterOptions={projectOptions}
          notebookOptions={notebooks}
          emptyBody={messages.notes.emptyBodyAll}
          newItemAction={newNote}
        />
      </div>
    </>
  );
}
