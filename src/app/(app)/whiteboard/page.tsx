import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/states";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { guardProjectScope } from "@/lib/project-page-helpers";
import { orNull } from "@/lib/row-access";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { WhiteboardForm } from "@/modules/whiteboard/components/whiteboard-form";
import { WhiteboardWorkspace } from "@/modules/whiteboard/components/whiteboard-workspace";
import { getWhiteboard, listWhiteboards } from "@/modules/whiteboard/repository/whiteboards";

const M = messages.whiteboard;

export const metadata: Metadata = { title: `${M.title} — ${messages.app.name}` };

/**
 * The whiteboards that belong to no project (top-level nav, /whiteboard): the shared space every
 * user may read and edit, where deleting needs Manager or being the board's maker. It is
 * a space of its own, so a project's boards are not listed here and ?board=<id> only opens a board from here.
 */
export default async function SharedWhiteboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const raw = flattenSearchParams(await searchParams);
  const [boards, allows] = await Promise.all([
    listWhiteboards(null, session.userId),
    getProjectPermissions(null, session.userId),
  ]);
  const picked =
    boards.find((each) => String(each.WhiteboardId) === raw.board) ?? boards[0] ?? null;
  const row = picked
    ? guardProjectScope(await orNull(getWhiteboard(picked.WhiteboardId, session.userId)), null)
    : null;
  const can = {
    create: allows("whiteboard:create"),
    update: allows("whiteboard:update"),
    delete: allows("whiteboard:delete") || (!!row?.MakerMayDelete && allows("whiteboard:update")),
  };

  return (
    <>
      <PageHeader title={row?.Name ?? M.title} />
      {row ? (
        <WhiteboardWorkspace
          key={row.WhiteboardId}
          projectId={null}
          row={row}
          boards={boards}
          can={can}
        />
      ) : (
        <div className="mt-3">
          <EmptyState
            title={M.none}
            body={can.create ? M.noneBodyAll : undefined}
            action={
              can.create ? (
                <div className="sm:w-80">
                  <WhiteboardForm projectId={null} />
                </div>
              ) : undefined
            }
          />
        </div>
      )}
    </>
  );
}
