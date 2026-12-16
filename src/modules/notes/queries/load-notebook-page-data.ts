import { isDatabaseTimeout, isDatabaseUnavailable } from "@/lib/errors";
import { viewerToday } from "@/lib/viewer-day";
import { getUserById } from "@/modules/auth/repository/users";
import { listNotebooks, listUngroupedNotes } from "../repository/notebooks";
import { listPageComments } from "../repository/page-comments";
import { listPageTemplates } from "../repository/page-templates";

export interface NotebookPageExtras {
  notebooks: Awaited<ReturnType<typeof listNotebooks>>;
  ungrouped: Awaited<ReturnType<typeof listUngroupedNotes>>;
  comments: Awaited<ReturnType<typeof listPageComments>>;
  templateData: Awaited<ReturnType<typeof listPageTemplates>>;
  today: string;
  author: string;
}

/**
 * Loads the sidebar shelves, review comments, templates, viewer date, and display name for a
 * notebook workspace in parallel. Routes kick this off alongside `getNoteWorkspace` so opening
 * a notebook never waits for two sequential database round-trips.
 */
export async function loadNotebookPageExtras(params: {
  noteId: number;
  projectId: number | null;
  userId: number;
  username: string;
}): Promise<NotebookPageExtras> {
  const { noteId, projectId, userId, username } = params;
  const [notebooks, ungrouped, comments, templateData, today, author] = await Promise.all([
    listNotebooks(userId, projectId),
    listUngroupedNotes(userId, projectId),
    listPageComments(noteId, userId),
    listPageTemplates(userId, projectId),
    // Display only: the date a template's {{today}} shows.
    viewerToday(),
    getUserById(userId, userId)
      .then((user) => user.DisplayName)
      .catch((error) => {
        if (isDatabaseUnavailable(error) || isDatabaseTimeout(error)) throw error;
        return username;
      }),
  ]);
  return { notebooks, ungrouped, comments, templateData, today, author };
}
