import { auth } from "@/lib/auth/provider";
import type { ProjectPermissions } from "@/modules/projects/repository/project-access";
import { listNotebooks, listUngroupedNotes } from "../repository/notebooks";
import { listPageComments } from "../repository/page-comments";
import type { NoteWorkspace } from "../schemas/note";
import { blockViews } from "./spatial/block-views";
import { SpatialWorkspace } from "./spatial/spatial-workspace";

/**
 * The body of both notebook routes (/projects/[id]/notes/[noteId] and /notes/[noteId]): the
 * spatial workspace (ADR-0084), with the shelves the actor may open so the switcher can move
 * between notes, and the review comments on this note's pages.
 * `allows` is bound to the notebook's project, or to the shared space.
 */
export async function NotebookPage({
  workspace,
  allows,
}: {
  workspace: NoteWorkspace;
  allows: ProjectPermissions;
}) {
  const session = await auth.requireSession();
  const { note, sections, tabs } = workspace;
  const [notebooks, ungrouped, comments] = await Promise.all([
    listNotebooks(session.userId, note.ProjectId),
    listUngroupedNotes(session.userId, note.ProjectId),
    listPageComments(note.NoteId, session.userId),
  ]);

  return (
    <div className="w-full">
      <SpatialWorkspace
        note={note}
        notebooks={notebooks}
        ungrouped={ungrouped}
        sections={sections}
        tabs={tabs}
        comments={comments}
        views={blockViews(tabs)}
        canCreate={allows("notes:create")}
        canUpdate={allows("notes:update")}
        canDelete={allows("notes:delete")}
      />
    </div>
  );
}
