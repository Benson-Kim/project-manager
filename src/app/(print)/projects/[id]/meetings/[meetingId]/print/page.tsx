import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { parseProjectId } from "@/app/(app)/projects/[id]/project-id";
import { auth } from "@/lib/auth/provider";
import { allowsWithOverrides } from "@/lib/auth/rbac";
import { messages } from "@/lib/messages";
import { guardProjectScope } from "@/lib/project-page-helpers";
import { takeUserSlot } from "@/lib/rate-limit";
import { orNotFound } from "@/lib/row-access";
import { MinutesPrintView } from "@/modules/meetings/components/minutes-print-view";
import { minutesRichViews } from "@/modules/meetings/components/minutes-rich-views";
import { getMeetingWorkspace } from "@/modules/meetings/repository/meetings";
import { listPrintTemplates } from "@/modules/meetings/repository/print-templates";
import { todayIso } from "@/modules/meetings/schemas/minutes";
import { templatesFor } from "@/modules/meetings/schemas/print-layout";
import { getProjectAccessInfo } from "@/modules/projects/repository/project-access";
import { getProjectById } from "@/modules/projects/repository/projects";

const M = messages.meetings;

export const metadata: Metadata = {
  title: `${M.printView} — ${messages.app.name}`,
};

/**
 * The printed minutes — /projects/[id]/meetings/[meetingId]/print, outside the app shell. The
 * page is laid out by the meeting's own layout, else the default template, else the built-in
 * layout that prints the sections in the workspace's order. MinutesDocument is the same renderer
 * the editor's print layout uses, so what the editor shows is what prints; the paper size, the
 * turn of the page, the margins and the page numbers come from the layout's named @page rule,
 * which follows the direction and format chosen on the page. One workspace read, so the page is
 * one consistent snapshot. A meeting of another project, or one the actor can't open, is not
 * found.
 */
export default async function MeetingMinutesPrintPage({
  params,
}: {
  params: Promise<{ id: string; meetingId: string }>;
}) {
  const session = await auth.requireSession();
  const { id, meetingId: rawMeetingId } = await params;
  const projectId = parseProjectId(id);
  const meetingId = parseProjectId(rawMeetingId);
  if (projectId === null || meetingId === null) notFound();
  if (!takeUserSlot("exports", session.userId).allowed) {
    return (
      <p className="py-8 text-center text-sm text-ink-muted">{messages.errors.RATE_LIMITED}</p>
    );
  }

  const [workspace, access] = await Promise.all([
    orNotFound(getMeetingWorkspace(meetingId, session.userId)),
    getProjectAccessInfo(projectId, session.userId),
  ]);
  const allows = (permission: Parameters<typeof allowsWithOverrides>[2]) =>
    allowsWithOverrides(access.level, access.overrides, permission);
  if (!allows("meetings:read")) notFound();
  const meeting = guardProjectScope(workspace.meeting, projectId);
  if (!meeting) notFound();
  const [project, templates] = await Promise.all([
    getProjectById(projectId, session.userId),
    listPrintTemplates(session.userId, projectId),
  ]);

  return (
    <MinutesPrintView
      workspace={workspace}
      projectId={projectId}
      projectName={project.ProjectName}
      userId={session.userId}
      today={todayIso()}
      templates={templatesFor(templates, projectId, session.userId)}
      canEdit={allows("meetings:update")}
      canShare={access.level === "Manager"}
      views={minutesRichViews(workspace)}
      backHref={`/projects/${projectId}/meetings/${meeting.MeetingId}`}
    />
  );
}
