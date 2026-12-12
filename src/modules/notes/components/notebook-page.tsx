import { auth } from "@/lib/auth/provider";
import { viewerToday } from "@/lib/viewer-day";
import { getUserById } from "@/modules/auth/repository/users";
import type { ProjectPermissions } from "@/modules/projects/repository/project-access";
import { listNotebooks, listUngroupedNotes } from "../repository/notebooks";
import { listPageComments } from "../repository/page-comments";
import { listPageTemplates } from "../repository/page-templates";
import { sampleContext } from "../notebook/placeholders";
import { templateLibrary } from "../notebook/template-library";
import type { NoteWorkspace } from "../schemas/note";
import { blockViews } from "./notebook/block-views";
import { templatePreviews } from "./notebook/page-templates/template-previews";
import { NotebookWorkspace } from "./notebook/workspace";

/**
 * The body of both notebook routes (/projects/[id]/notes/[noteId] and /notes/[noteId]): the
 * notebook workspace (ADR-0084), with the shelves the actor may open so the switcher can move
 * between notes, and the review comments on this note's pages.
 * `allows` is bound to the notebook's project, or to the shared space. `project` names that project
 * and says whether the person manages it, for the page templates they may share with it.
 */
export async function NotebookPage({
  workspace,
  allows,
  project = null,
  isExternal = false,
}: {
  workspace: NoteWorkspace;
  allows: ProjectPermissions;
  project?: { name: string; canShareTemplates: boolean } | null;
  isExternal?: boolean;
}) {
  const session = await auth.requireSession();
  const { note, sections, tabs } = workspace;
  const [notebooks, ungrouped, comments, templateData, today, author] = await Promise.all([
    listNotebooks(session.userId, note.ProjectId),
    listUngroupedNotes(session.userId, note.ProjectId),
    listPageComments(note.NoteId, session.userId),
    listPageTemplates(session.userId, note.ProjectId),
    // Display only: the date a template's {{today}} shows.
    viewerToday(),
    getUserById(session.userId, session.userId)
      .then((user) => user.DisplayName)
      .catch(() => session.username),
  ]);
  const notebookName = notebooks.find((n) => n.NotebookId === note.NotebookId)?.Title ?? null;
  const projectName = project?.name ?? null;
  const previews = templatePreviews(
    templateLibrary(templateData, note.ProjectId),
    sampleContext({ today, projectName, notebookName, author }),
  );

  return (
    <div className="w-full">
      <NotebookWorkspace
        note={note}
        notebooks={notebooks}
        ungrouped={ungrouped}
        sections={sections}
        tabs={tabs}
        comments={comments}
        views={blockViews(tabs)}
        templates={{
          data: templateData,
          previews,
          today,
          author,
          projectName,
          canShare: project?.canShareTemplates ?? false,
        }}
        canCreate={allows("notes:create")}
        canUpdate={allows("notes:update")}
        canDelete={allows("notes:delete")}
        isExternal={isExternal}
      />
    </div>
  );
}
